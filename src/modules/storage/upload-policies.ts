import { FileVisibility, MediaKind } from '../../generated/prisma/client';
import type { ImageOutput } from './image-optimizer';

/** Reglas de un tipo de archivo, sin decir dónde se guarda. */
export interface UploadRules {
  visibility: FileVisibility;
  maxBytes: number;
  /** mime → extensión guardada. */
  allowed: Record<string, string>;
  /** Si existe, las imágenes se convierten antes de guardarse (ver ImageOptimizer). */
  imageOutput?: ImageOutput;
}

export interface UploadPolicy extends UploadRules {
  folder: string;
}

const MB = 1024 * 1024;

/** Toda política que admita imágenes las guarda en WebP y sin metadatos (`imageOutput`). Lo comprueba `upload-policies.spec.ts`. */
export const UploadPolicies = {
  propertyImage: {
    visibility: FileVisibility.public,
    maxBytes: 10 * MB,
    allowed: { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/avif': '.avif' },
    // Todas las fotos de anuncios se guardan en WebP, ≤ 2560 px y sin metadatos (GPS incluido).
    imageOutput: { format: 'webp', quality: 82, maxDimension: 2560, maxInputPixels: 50_000_000 },
  },
  propertyVideo: {
    visibility: FileVisibility.public,
    maxBytes: 100 * MB,
    allowed: { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' },
  },
  propertyDocument: {
    visibility: FileVisibility.private,
    maxBytes: 20 * MB,
    allowed: { 'application/pdf': '.pdf' },
  },
  avatar: {
    visibility: FileVisibility.public,
    maxBytes: 5 * MB,
    allowed: { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' },
    imageOutput: { format: 'webp', quality: 82, maxDimension: 512, square: true, maxInputPixels: 50_000_000 },
  },
  verificationDocument: {
    folder: 'verification',
    visibility: FileVisibility.private,
    maxBytes: 15 * MB,
    allowed: { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' },
    // Más calidad y tamaño que las fotos: hay que poder leer la letra pequeña. Los PDF no cambian.
    imageOutput: { format: 'webp', quality: 92, maxDimension: 4000, maxInputPixels: 50_000_000 },
  },
} as const satisfies Record<string, UploadRules & { folder?: string }>;

const PROPERTY_MEDIA: Record<MediaKind, { subfolder: string; rules: UploadRules }> = {
  image: { subfolder: 'images', rules: UploadPolicies.propertyImage },
  video: { subfolder: 'videos', rules: UploadPolicies.propertyVideo },
  document: { subfolder: 'documents', rules: UploadPolicies.propertyDocument },
};

/** Carpeta de un anuncio. Usa el id, nunca el título ni la dirección: es estable y no revela datos en la URL. */
export function propertyFolder(propertyId: string): string {
  return `properties/${propertyId}`;
}

/** Carpeta de las fotos de perfil de una cuenta: usa el id, nunca el correo. */
export function avatarFolder(userId: string): string {
  return `avatars/${userId}`;
}

export function avatarPolicy(userId: string): UploadPolicy {
  return { ...UploadPolicies.avatar, folder: avatarFolder(userId) };
}

/** `properties/<id>/images`, `/videos` o `/documents`, con las reglas de cada tipo. */
export function propertyMediaPolicy(kind: MediaKind, propertyId: string): UploadPolicy {
  const { subfolder, rules } = PROPERTY_MEDIA[kind];
  return { ...rules, folder: `${propertyFolder(propertyId)}/${subfolder}` };
}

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
