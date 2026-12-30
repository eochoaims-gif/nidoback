import { Injectable, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import sharp, { type OutputInfo } from 'sharp';

/** Cómo se normaliza una imagen antes de guardarla. */
export interface ImageOutput {
  format: 'webp';
  /** Calidad WebP (1-100). */
  quality: number;
  /** Lado mayor máximo en píxeles: las imágenes más grandes se reducen (nunca se amplían). */
  maxDimension: number;
  /** Recorta al centro y deja un cuadrado exacto de `maxDimension` (amplía si hace falta). Por defecto conserva la proporción. */
  square?: boolean;
  /** Rechaza imágenes con más píxeles (protege la memoria frente a "bombas de descompresión"). */
  maxInputPixels: number;
}

export interface OptimizedImage {
  data: Buffer;
  mimeType: 'image/webp';
  extension: '.webp';
  width: number;
  height: number;
}

// Menos memoria en instancias pequeñas: sin caché de libvips y un hilo por imagen.
sharp.cache(false);
sharp.concurrency(1);

/**
 * Convierte las fotos subidas a WebP (sharp/libvips):
 * - endereza según la orientación EXIF y después elimina TODOS los metadatos (EXIF, GPS, XMP);
 * - reduce el lado mayor a `maxDimension`;
 * - procesa una imagen a la vez (cola) para no agotar la memoria con subidas simultáneas.
 * Independiente del proveedor de almacenamiento (disco, Cloudinary, S3…).
 */
@Injectable()
export class ImageOptimizer {
  private queue: Promise<unknown> = Promise.resolve();

  optimize(input: Buffer, output: ImageOutput): Promise<OptimizedImage> {
    const run = this.queue.then(() => this.convert(input, output));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async convert(input: Buffer, output: ImageOutput): Promise<OptimizedImage> {
    let result: { data: Buffer; info: OutputInfo };
    try {
      result = await sharp(input, { limitInputPixels: output.maxInputPixels, failOn: 'error' })
        .rotate()
        .resize({
          width: output.maxDimension,
          height: output.maxDimension,
          ...(output.square ? { fit: 'cover', position: 'centre' } : { fit: 'inside', withoutEnlargement: true }),
        })
        .webp({ quality: output.quality, effort: 4 })
        .toBuffer({ resolveWithObject: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/pixel limit/i.test(message)) {
        throw new PayloadTooLargeException({
          code: 'FILE_TOO_LARGE',
          message: `La imagen supera ${Math.round(output.maxInputPixels / 1_000_000)} megapíxeles.`,
        });
      }
      throw new UnsupportedMediaTypeException({ code: 'FILE_TYPE_NOT_ALLOWED', message: 'La imagen está dañada o no se puede leer.' });
    }
    return { data: result.data, mimeType: 'image/webp', extension: '.webp', width: result.info.width, height: result.info.height };
  }
}
