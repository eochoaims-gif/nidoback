import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, type UploadApiOptions } from 'cloudinary';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { FileVisibility } from '../../generated/prisma/client';
import { cloudinaryCredentials, type EnvironmentVariables } from '../../config/env.validation';
import { StorageProvider } from './storage.provider';

type ResourceType = 'image' | 'video' | 'raw';

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov']);

/**
 * Almacenamiento en Cloudinary (Strategy de StorageProvider).
 * - Archivos `public` (fotos y vídeos de anuncios): tipo `upload`, servidos por la CDN de Cloudinary;
 *   las imágenes con `f_auto,q_auto` (formato y calidad óptimos para cada navegador).
 * - Archivos `private` (documentos de verificación): tipo `authenticated`. Solo se leen con un enlace de
 *   descarga privada firmado que genera el servidor; nunca se exponen al cliente (la API los reenvía tras comprobar permisos).
 * - Los PDF y demás se guardan como `raw` (sin transformaciones).
 * Las claves son las mismas que en disco (`properties/images/<uuid>.jpg`), bajo `CLOUDINARY_FOLDER`.
 */
@Injectable()
export class CloudinaryStorage extends StorageProvider {
  private readonly folder: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    super();
    const credentials = cloudinaryCredentials({
      CLOUDINARY_URL: config.get('CLOUDINARY_URL', { infer: true }),
      CLOUDINARY_CLOUD_NAME: config.get('CLOUDINARY_CLOUD_NAME', { infer: true }),
      CLOUDINARY_API_KEY: config.get('CLOUDINARY_API_KEY', { infer: true }),
      CLOUDINARY_API_SECRET: config.get('CLOUDINARY_API_SECRET', { infer: true }),
    });
    if (!credentials) throw new Error('Credenciales de Cloudinary incompletas.');
    // analytics: false evita el parámetro ?_a=… (telemetría del SDK) en cada URL pública.
    cloudinary.config({ cloud_name: credentials.cloudName, api_key: credentials.apiKey, api_secret: credentials.apiSecret, secure: true, analytics: false });
    this.folder = config.get('CLOUDINARY_FOLDER', { infer: true }).replace(/^\/+|\/+$/g, '');
  }

  async save(key: string, data: Buffer, visibility: FileVisibility): Promise<void> {
    const { publicId, resourceType } = this.locate(key);
    const options: UploadApiOptions = {
      public_id: publicId,
      resource_type: resourceType,
      type: this.deliveryType(visibility),
      overwrite: false,
      unique_filename: false,
      use_filename: false,
    };
    await new Promise<void>((resolve, reject) => {
      const upload = cloudinary.uploader.upload_stream(options, (error) => (error ? reject(new Error(error.message)) : resolve()));
      upload.end(data);
    });
  }

  async read(key: string, visibility: FileVisibility): Promise<Readable> {
    const url = visibility === FileVisibility.public ? this.originalUrl(key) : this.signedUrl(key);
    const response = await fetch(url);
    if (!response.ok || !response.body) {
      throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'Archivo no encontrado.' });
    }
    return Readable.fromWeb(response.body as WebReadableStream<Uint8Array>);
  }

  async delete(key: string, visibility: FileVisibility): Promise<void> {
    const { publicId, resourceType } = this.locate(key);
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type: this.deliveryType(visibility), invalidate: true });
  }

  publicUrl(key: string): string {
    const { publicId, resourceType, extension } = this.locate(key);
    if (resourceType === 'image') {
      return cloudinary.url(publicId, { resource_type: 'image', type: 'upload', secure: true, fetch_format: 'auto', quality: 'auto' });
    }
    return cloudinary.url(publicId, { resource_type: resourceType, type: 'upload', secure: true, ...(resourceType === 'video' ? { format: extension.slice(1) } : {}) });
  }

  /** URL del archivo original, sin transformaciones (para copiarlo o descargarlo desde el servidor). */
  private originalUrl(key: string): string {
    const { publicId, resourceType, extension } = this.locate(key);
    return cloudinary.url(publicId, { resource_type: resourceType, type: 'upload', secure: true, ...(resourceType === 'raw' ? {} : { format: extension.slice(1) }) });
  }

  /**
   * Enlace de descarga privada de la API de Cloudinary (firmado con el API Secret y con caducidad de 1 h).
   * Es el método que Cloudinary admite para `authenticated` sin configurar tokens en la cuenta
   * (la URL de entrega firmada responde 401). Solo lo usa el servidor; nunca se envía al cliente.
   */
  private signedUrl(key: string): string {
    const { publicId, resourceType, extension } = this.locate(key);
    return cloudinary.utils.private_download_url(publicId, resourceType === 'raw' ? '' : extension.slice(1), {
      resource_type: resourceType,
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    });
  }

  private deliveryType(visibility: FileVisibility): 'upload' | 'authenticated' {
    return visibility === FileVisibility.public ? 'upload' : 'authenticated';
  }

  /** `properties/images/abc.jpg` → `nido-dev/properties/images/abc` (imagen). Los `raw` conservan la extensión. */
  locate(key: string): { publicId: string; resourceType: ResourceType; extension: string } {
    if (key.includes('..') || key.startsWith('/')) throw new Error('Clave de almacenamiento no válida.');
    const extension = posix.extname(key).toLowerCase();
    const resourceType: ResourceType = IMAGE_EXTENSIONS.has(extension) ? 'image' : VIDEO_EXTENSIONS.has(extension) ? 'video' : 'raw';
    const path = resourceType === 'raw' ? key : key.slice(0, key.length - extension.length);
    return { publicId: this.folder ? `${this.folder}/${path}` : path, resourceType, extension };
  }
}
