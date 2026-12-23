import { BadRequestException, ConflictException, Injectable, Logger, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileVisibility, type StoredFile } from '../../generated/prisma/client';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { EnvironmentVariables } from '../../config/env.validation';
import { posix } from 'node:path';
import type { Readable } from 'node:stream';
import { PrismaService } from '../../prisma/prisma.service';
import { ImageOptimizer } from './image-optimizer';
import { StorageProvider, type DirectUploadTicket } from './storage.provider';
import { matchesSignature, type UploadPolicy } from './upload-policies';

export interface DirectUploadRequest {
  fileName: string;
  mimeType: string;
  size: number;
}

export interface DirectUploadDto {
  upload: DirectUploadTicket;
  uploadToken: string;
}

/** Datos firmados del token de subida: dueño, contexto (anuncio), clave, nombre y caducidad. */
interface UploadClaims {
  o: string;
  c: string;
  k: string;
  n: string;
  e: number;
}

/** `{ 'video/mp4': '.mp4' }` → `['mp4']`. */
function formatsOf(policy: UploadPolicy): string[] {
  return Object.values(policy.allowed as Record<string, string>).map((extension) => extension.slice(1));
}

export interface StoredFileDto {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  url: string | null;
  createdAt: string;
}

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageProvider,
    private readonly images: ImageOptimizer,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  // ───────── Subida directa al proveedor (vídeos grandes) ─────────

  /**
   * Valida lo declarado (tipo y tamaño) y devuelve los datos para que el navegador suba el archivo
   * directamente al proveedor, más un `uploadToken` firmado para confirmar la subida.
   * 409 DIRECT_UPLOAD_UNAVAILABLE si el proveedor no lo admite: el cliente usa la subida normal.
   */
  createDirectUpload(ownerId: string, policy: UploadPolicy, declared: DirectUploadRequest, context: string): DirectUploadDto {
    if (declared.size > policy.maxBytes) {
      throw new PayloadTooLargeException({ code: 'FILE_TOO_LARGE', message: `Tamaño máximo: ${policy.maxBytes} bytes.` });
    }
    const allowed = policy.allowed as Record<string, string>;
    const extension = allowed[declared.mimeType];
    if (!extension) {
      throw new UnsupportedMediaTypeException({ code: 'FILE_TYPE_NOT_ALLOWED', message: `Tipos permitidos: ${Object.keys(allowed).join(', ')}.` });
    }
    const storageKey = `${policy.folder}/${randomUUID()}${extension}`;
    const ticket = this.storage.createDirectUpload(storageKey, policy.visibility, formatsOf(policy));
    if (!ticket) {
      throw new ConflictException({ code: 'DIRECT_UPLOAD_UNAVAILABLE', message: 'Este almacenamiento no admite subida directa: use la subida normal.' });
    }
    const claims: UploadClaims = {
      o: ownerId,
      c: context,
      k: storageKey,
      n: sanitizeName(declared.fileName),
      e: Date.parse(ticket.expiresAt),
    };
    return { upload: ticket, uploadToken: this.sign(claims) };
  }

  /**
   * Confirma una subida directa: comprueba la firma del token, que el archivo exista en el proveedor y
   * su tamaño y formato REALES. Si no cumple, lo borra del proveedor. Devuelve el registro guardado.
   */
  async completeDirectUpload(ownerId: string, policy: UploadPolicy, uploadToken: string, context: string): Promise<StoredFile> {
    const claims = this.verify(uploadToken);
    if (!claims || claims.o !== ownerId || claims.c !== context || !claims.k.startsWith(`${policy.folder}/`)) {
      throw new BadRequestException({ code: 'INVALID_UPLOAD_TOKEN', message: 'El token de subida no es válido.' });
    }
    // El token caduca con la firma del proveedor, más un margen para terminar subidas largas.
    if (Date.now() > claims.e + 60 * 60 * 1000) {
      throw new BadRequestException({ code: 'INVALID_UPLOAD_TOKEN', message: 'El token de subida ha caducado.' });
    }
    if (await this.prisma.storedFile.count({ where: { storageKey: claims.k } })) {
      throw new ConflictException({ code: 'UPLOAD_ALREADY_COMPLETED', message: 'Esta subida ya se confirmó.' });
    }
    const info = await this.storage.inspect(claims.k, policy.visibility);
    if (!info) throw new BadRequestException({ code: 'UPLOAD_NOT_FOUND', message: 'No se encontró el archivo subido.' });

    const mimeType = Object.entries(policy.allowed as Record<string, string>).find(([, extension]) => extension.slice(1) === info.format)?.[0];
    const discard = () => this.storage.delete(claims.k, policy.visibility).catch(() => undefined);
    if (info.bytes > policy.maxBytes) {
      await discard();
      throw new PayloadTooLargeException({ code: 'FILE_TOO_LARGE', message: `Tamaño máximo: ${policy.maxBytes} bytes.` });
    }
    if (!mimeType) {
      await discard();
      throw new UnsupportedMediaTypeException({ code: 'FILE_TYPE_NOT_ALLOWED', message: `Tipos permitidos: ${Object.keys(policy.allowed).join(', ')}.` });
    }
    try {
      return await this.prisma.storedFile.create({
        data: { ownerId, storageKey: claims.k, visibility: policy.visibility, originalName: claims.n, mimeType, size: info.bytes },
      });
    } catch (error) {
      await discard();
      throw error;
    }
  }

  private sign(claims: UploadClaims): string {
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${payload}.${this.mac(payload)}`;
  }

  private verify(token: string): UploadClaims | null {
    const [payload, mac] = token.split('.');
    if (!payload || !mac) return null;
    const expected = Buffer.from(this.mac(payload));
    const received = Buffer.from(mac);
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
    try {
      return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as UploadClaims;
    } catch {
      return null;
    }
  }

  private mac(payload: string): string {
    // Clave derivada del secreto JWT con un propósito propio (no sirve como token de sesión).
    const key = createHmac('sha256', this.config.get('JWT_ACCESS_SECRET', { infer: true })).update('nido:direct-upload').digest();
    return createHmac('sha256', key).update(payload).digest('base64url');
  }

  /** Valida (tamaño, tipo y firma) y guarda un archivo subido. */
  async store(ownerId: string, file: Express.Multer.File | undefined, policy: UploadPolicy): Promise<StoredFile> {
    if (!file) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Adjunte un archivo en el campo "file".' });
    if (file.size > policy.maxBytes) {
      throw new PayloadTooLargeException({ code: 'FILE_TOO_LARGE', message: `Tamaño máximo: ${policy.maxBytes} bytes.` });
    }
    const allowed = policy.allowed as Record<string, string>;
    const extension = allowed[file.mimetype];
    if (!extension || !matchesSignature(file.mimetype, file.buffer)) {
      throw new UnsupportedMediaTypeException({
        code: 'FILE_TYPE_NOT_ALLOWED',
        message: `Tipos permitidos: ${Object.keys(allowed).join(', ')}.`,
      });
    }

    let content = { data: file.buffer, mimeType: file.mimetype, extension, originalName: file.originalname };
    if (policy.imageOutput && file.mimetype.startsWith('image/')) {
      const image = await this.images.optimize(file.buffer, policy.imageOutput);
      content = { data: image.data, mimeType: image.mimeType, extension: image.extension, originalName: withExtension(file.originalname, image.extension) };
    }

    const storageKey = `${policy.folder}/${randomUUID()}${content.extension}`;
    await this.storage.save(storageKey, content.data, policy.visibility);
    try {
      return await this.prisma.storedFile.create({
        data: {
          ownerId,
          storageKey,
          visibility: policy.visibility,
          originalName: sanitizeName(content.originalName),
          mimeType: content.mimeType,
          size: content.data.length,
        },
      });
    } catch (error) {
      await this.storage.delete(storageKey, policy.visibility);
      throw error;
    }
  }

  /** Copia física de un archivo en la carpeta indicada (p. ej., la del anuncio duplicado). */
  async duplicate(file: StoredFile, ownerId: string, folder: string): Promise<StoredFile> {
    const stream = await this.storage.read(file.storageKey, file.visibility);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    const storageKey = `${folder}/${randomUUID()}${posix.extname(file.storageKey)}`;
    await this.storage.save(storageKey, Buffer.concat(chunks), file.visibility);
    return this.prisma.storedFile.create({
      data: { ownerId, storageKey, visibility: file.visibility, originalName: file.originalName, mimeType: file.mimeType, size: file.size },
    });
  }

  /** Borra el registro y el archivo. El fallo del disco no bloquea la operación. */
  async remove(file: Pick<StoredFile, 'id' | 'storageKey' | 'visibility'>): Promise<void> {
    await this.prisma.storedFile.delete({ where: { id: file.id } });
    await this.storage.delete(file.storageKey, file.visibility).catch((error: unknown) => {
      this.logger.warn(`No se pudo borrar ${file.storageKey}: ${String(error)}`);
    });
  }

  /** Borra solo los archivos físicos (los registros ya se eliminaron en cascada) y las carpetas que queden vacías. */
  async purgeStorage(files: Pick<StoredFile, 'storageKey' | 'visibility'>[], folders: string[]): Promise<void> {
    // Un fallo del proveedor no deshace el borrado del anuncio, pero queda registrado para limpiar el archivo huérfano.
    await Promise.all(
      files.map((file) =>
        this.storage.delete(file.storageKey, file.visibility).catch((error: unknown) => {
          this.logger.warn(`No se pudo borrar ${file.storageKey}: ${String(error)}`);
        }),
      ),
    );
    await Promise.all(
      folders.map((folder) =>
        this.storage.removeEmptyFolder(folder).catch((error: unknown) => {
          this.logger.warn(`No se pudo quitar la carpeta ${folder}: ${String(error)}`);
        }),
      ),
    );
  }

  open(file: Pick<StoredFile, 'storageKey' | 'visibility'>): Promise<Readable> {
    return this.storage.read(file.storageKey, file.visibility);
  }

  urlFor(file: Pick<StoredFile, 'storageKey' | 'visibility'>): string | null {
    return file.visibility === FileVisibility.public ? this.storage.publicUrl(file.storageKey) : null;
  }

  toDto(file: StoredFile): StoredFileDto {
    return {
      id: file.id,
      originalName: file.originalName,
      mimeType: file.mimeType,
      size: file.size,
      url: this.urlFor(file),
      createdAt: file.createdAt.toISOString(),
    };
  }
}

function sanitizeName(name: string): string {
  return name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 180) || 'archivo';
}

/** `salon.PNG` → `salon.webp` (el nombre mostrado coincide con el formato guardado). */
function withExtension(name: string, extension: string): string {
  const base = posix.basename(name.replace(/\\/g, '/'));
  const dot = base.lastIndexOf('.');
  return `${dot > 0 ? base.slice(0, dot) : base}${extension}`;
}
