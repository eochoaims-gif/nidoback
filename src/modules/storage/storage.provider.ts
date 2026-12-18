import type { FileVisibility } from '../../generated/prisma/client';
import type { Readable } from 'node:stream';

/**
 * Patrón Strategy: contrato de almacenamiento de archivos.
 * Hoy existe `LocalDiskStorage`; para producción basta con añadir otra
 * implementación (S3, R2, Cloudinary…) y registrarla en StorageModule.
 */
export abstract class StorageProvider {
  abstract save(key: string, data: Buffer, visibility: FileVisibility): Promise<void>;
  abstract read(key: string, visibility: FileVisibility): Promise<Readable>;
  abstract delete(key: string, visibility: FileVisibility): Promise<void>;
  /** URL pública; solo válida para archivos `public`. */
  abstract publicUrl(key: string): string;
}
