import { BadRequestException, Injectable, Logger, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import { FileVisibility, type StoredFile } from '../../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import type { Readable } from 'node:stream';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageProvider } from './storage.provider';
import { matchesSignature, type UploadPolicy } from './upload-policies';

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
  ) {}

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

    const storageKey = `${policy.folder}/${randomUUID()}${extension}`;
    await this.storage.save(storageKey, file.buffer, policy.visibility);
    try {
      return await this.prisma.storedFile.create({
        data: {
          ownerId,
          storageKey,
          visibility: policy.visibility,
          originalName: sanitizeName(file.originalname),
          mimeType: file.mimetype,
          size: file.size,
        },
      });
    } catch (error) {
      await this.storage.delete(storageKey, policy.visibility);
      throw error;
    }
  }

  /** Copia física de un archivo (p. ej., al duplicar un anuncio). */
  async duplicate(file: StoredFile, ownerId: string): Promise<StoredFile> {
    const stream = await this.storage.read(file.storageKey, file.visibility);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    const storageKey = `${posix.dirname(file.storageKey)}/${randomUUID()}${posix.extname(file.storageKey)}`;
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

  /** Borra solo los archivos físicos (los registros ya se eliminaron en cascada). */
  async purgeStorage(files: Pick<StoredFile, 'storageKey' | 'visibility'>[]): Promise<void> {
    await Promise.all(files.map((file) => this.storage.delete(file.storageKey, file.visibility).catch(() => undefined)));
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
