import { FileVisibility } from '../../generated/prisma/client';
import type { ImageOutput } from './image-optimizer';

export interface UploadPolicy {
  folder: string;
  visibility: FileVisibility;
  maxBytes: number;
  /** mime → extensión guardada. */
  allowed: Record<string, string>;
  /** Si existe, las imágenes se convierten antes de guardarse (ver ImageOptimizer). */
  imageOutput?: ImageOutput;
}

const MB = 1024 * 1024;

export const UploadPolicies = {
  propertyImage: {
    folder: 'properties/images',
    visibility: FileVisibility.public,
    maxBytes: 10 * MB,
    allowed: { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/avif': '.avif' },
    // Todas las fotos de anuncios se guardan en WebP, ≤ 2560 px y sin metadatos (GPS incluido).
    imageOutput: { format: 'webp', quality: 82, maxDimension: 2560, maxInputPixels: 50_000_000 },
  },
  propertyVideo: {
    folder: 'properties/videos',
    visibility: FileVisibility.public,
    maxBytes: 100 * MB,
    allowed: { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' },
  },
  propertyDocument: {
    folder: 'properties/documents',
    visibility: FileVisibility.private,
    maxBytes: 20 * MB,
    allowed: { 'application/pdf': '.pdf' },
  },
  verificationDocument: {
    folder: 'verification',
    visibility: FileVisibility.private,
    maxBytes: 15 * MB,
    allowed: { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' },
  },
} as const satisfies Record<string, UploadPolicy>;

/** Límite global de multer (el mayor de las políticas); cada política aplica el suyo. */
export const MAX_UPLOAD_BYTES = 100 * MB;

/** Comprueba la firma real del archivo: no se confía en el mime declarado por el cliente. */
export function matchesSignature(mimeType: string, data: Buffer): boolean {
  const ascii = (start: number, end: number) => data.subarray(start, end).toString('latin1');
  switch (mimeType) {
    case 'image/jpeg':
      return data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    case 'image/png':
      return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp':
      return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    case 'image/avif':
      return ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12));
    case 'video/mp4':
    case 'video/quicktime':
      return ascii(4, 8) === 'ftyp';
    case 'video/webm':
      return data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    case 'application/pdf':
      return ascii(0, 5) === '%PDF-';
    default:
      return false;
  }
}
