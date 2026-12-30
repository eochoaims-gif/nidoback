import type { Response } from 'supertest';
import sharp from 'sharp';
import { bearer, client, PDF_MINIMAL, register, type Session } from './support/api';
import { createTestApp, resetDatabase, type TestApp } from './support/test-app';

/** Los formatos de foto acaban siempre en WebP. (Las fotos de perfil se prueban en `avatar.e2e-spec.ts`.) */
describe('Formato de las imágenes de los documentos (e2e)', () => {
  let t: TestApp;
  let owner: Session;

  const send = (data: Buffer, contentType: string, filename: string) =>
    client(t).post('/me/advertiser/documents?kind=identity').set(bearer(owner.accessToken)).attach('file', data, { filename, contentType });
  const download = async (): Promise<Response> =>
    client(t).get('/me/advertiser/documents/identity/file').set(bearer(owner.accessToken)).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk)).on('end', () => done(null, Buffer.concat(chunks)));
    });
  const stored = () => t.prisma.storedFile.findMany({ where: { ownerId: owner.userId } });

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    t.throttler.reset();
    owner = await register(t, { intent: 'publicar', profile: 'particular' });
  });

  it.each(['jpeg', 'png'] as const)('un documento en %s se guarda en WebP, sin metadatos ni pérdida de tamaño, y sigue siendo privado', async (format) => {
    const photo = await sharp({ create: { width: 2400, height: 1500, channels: 3, background: '#ddeeff' } })
      .withExif({ IFD0: { Copyright: 'privado' }, IFD3: { GPSLatitudeRef: 'N' } }).toFormat(format).toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    expect((await send(photo, `image/${format}`, 'pasaporte.jpg')).status).toBe(201);

    const [file] = await stored();
    expect(file).toMatchObject({ mimeType: 'image/webp', visibility: 'private', originalName: 'pasaporte.webp' });
    expect(file.storageKey).toMatch(/\.webp$/);

    const res = await download();
    expect(res.headers['content-type']).toBe('image/webp');
    const metadata = await sharp(res.body as Buffer).metadata();
    expect(metadata).toMatchObject({ format: 'webp', width: 2400, height: 1500 });
    expect(metadata.exif).toBeUndefined();
  });

  it('reduce los documentos de más de 4000 px', async () => {
    const huge = await sharp({ create: { width: 5000, height: 2500, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
    expect((await send(huge, 'image/jpeg', 'dni.jpg')).status).toBe(201);
    expect(await sharp((await download()).body as Buffer).metadata()).toMatchObject({ width: 4000, height: 2000 });
  });

  it('un PDF se guarda sin cambios', async () => {
    expect((await send(PDF_MINIMAL, 'application/pdf', 'dni.pdf')).status).toBe(201);
    expect((await stored())[0]).toMatchObject({ mimeType: 'application/pdf', originalName: 'dni.pdf', size: PDF_MINIMAL.length });
    expect((await download()).body).toEqual(PDF_MINIMAL);
  });

  it('una imagen dañada se rechaza y no sustituye el documento anterior', async () => {
    await send(PDF_MINIMAL, 'application/pdf', 'dni.pdf');
    const res = await send(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(64)]), 'image/jpeg', 'dni.jpg');
    expect(res.status).toBe(415);
    expect((await stored()).map((file) => file.originalName)).toEqual(['dni.pdf']);
  });
});
