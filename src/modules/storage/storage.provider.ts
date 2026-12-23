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

  /** Quita una carpeta ya vacía y sus subcarpetas vacías. Nunca borra archivos; si no existe, no hace nada. */
  abstract removeEmptyFolder(folder: string): Promise<void>;

  /**
   * Subida directa desde el navegador al proveedor (sin pasar el archivo por la memoria de la API).
   * Capacidad opcional: `null` si el proveedor no la ofrece (p. ej. el disco local).
   */
  createDirectUpload(_key: string, _visibility: FileVisibility, _allowedFormats: string[]): DirectUploadTicket | null {
    return null;
  }

  /** Datos reales de un archivo subido directamente (`null` si no existe). */
  inspect(_key: string, _visibility: FileVisibility): Promise<StoredObjectInfo | null> {
    return Promise.resolve(null);
  }
}

/** Datos para que el navegador envíe el archivo como `multipart/form-data` a `url` (campo `file`). */
export interface DirectUploadTicket {
  url: string;
  fields: Record<string, string>;
  expiresAt: string;
}

export interface StoredObjectInfo {
  bytes: number;
  /** Formato detectado por el proveedor (mp4, webm, mov…). */
  format: string;
}
