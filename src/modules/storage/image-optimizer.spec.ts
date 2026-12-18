import sharp from 'sharp';
import { ImageOptimizer, type ImageOutput } from './image-optimizer';

const OUTPUT: ImageOutput = { format: 'webp', quality: 82, maxDimension: 2560, maxInputPixels: 50_000_000 };
const optimizer = new ImageOptimizer();

function image(width: number, height: number, format: 'png' | 'jpeg' = 'png', exif = false): Promise<Buffer> {
  let pipeline = sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } });
  if (exif) pipeline = pipeline.withExif({ IFD0: { Make: 'Telefono', Copyright: 'privado' }, IFD3: { GPSLatitudeRef: 'N' } });
  return format === 'png' ? pipeline.png().toBuffer() : pipeline.jpeg().withMetadata({ orientation: exif ? 6 : 1 }).toBuffer();
}

describe('ImageOptimizer', () => {
  it('convierte PNG y JPG a WebP', async () => {
    for (const input of [await image(800, 600, 'png'), await image(800, 600, 'jpeg')]) {
      const result = await optimizer.optimize(input, OUTPUT);
      expect(result).toMatchObject({ mimeType: 'image/webp', extension: '.webp', width: 800, height: 600 });
      expect((await sharp(result.data).metadata()).format).toBe('webp');
    }
  });

  it('reduce el lado mayor a 2560 px sin deformar y nunca amplía', async () => {
    const big = await optimizer.optimize(await image(5000, 2500), OUTPUT);
    expect([big.width, big.height]).toEqual([2560, 1280]);
    const small = await optimizer.optimize(await image(300, 200), OUTPUT);
    expect([small.width, small.height]).toEqual([300, 200]);
  });

  it('endereza según EXIF y elimina los metadatos (GPS incluido)', async () => {
    const result = await optimizer.optimize(await image(400, 200, 'jpeg', true), OUTPUT);
    expect([result.width, result.height]).toEqual([200, 400]); // orientación 6 = girada 90°
    const metadata = await sharp(result.data).metadata();
    expect(metadata.exif).toBeUndefined();
    expect(metadata.orientation).toBeUndefined();
  });

  it('rechaza imágenes con demasiados píxeles (413) y archivos dañados (415)', async () => {
    await expect(optimizer.optimize(await image(1000, 1000), { ...OUTPUT, maxInputPixels: 500_000 })).rejects.toMatchObject({ status: 413 });
    const broken = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
    await expect(optimizer.optimize(broken, OUTPUT)).rejects.toMatchObject({ status: 415 });
  });

  it('procesa en cola: un error no bloquea las siguientes', async () => {
    const ok = await image(50, 50);
    const results = await Promise.allSettled([optimizer.optimize(Buffer.from('x'), OUTPUT), optimizer.optimize(ok, OUTPUT), optimizer.optimize(ok, OUTPUT)]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
  });
});
