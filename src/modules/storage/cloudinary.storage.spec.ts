import { Readable } from 'node:stream';
import { FileVisibility } from '../../generated/prisma/client';

const uploads: Array<{ options: Record<string, unknown>; data: Buffer }> = [];
const destroy = jest.fn().mockResolvedValue({ result: 'ok' });
const resource = jest.fn();
const deleteFolder = jest.fn();
jest.mock('cloudinary', () => {
  const actual = jest.requireActual('cloudinary');
  return {
    v2: {
      config: actual.v2.config,
      url: actual.v2.url,
      utils: actual.v2.utils,
      api: { resource: (...args: unknown[]) => resource(...args), delete_folder: (...args: unknown[]) => deleteFolder(...args) },
      uploader: {
        upload_stream: (options: Record<string, unknown>, callback: (error?: { message: string }) => void) => ({
          end: (data: Buffer) => {
            uploads.push({ options, data });
            callback();
          },
        }),
        destroy: (...args: unknown[]) => destroy(...args),
      },
    },
  };
});

import { CloudinaryStorage } from './cloudinary.storage';

const values: Record<string, string> = { CLOUDINARY_URL: 'cloudinary://123:secreto@demo-cloud', CLOUDINARY_FOLDER: 'nido-test' };
const storage = new CloudinaryStorage({ get: (key: string) => values[key] } as never);

describe('CloudinaryStorage', () => {
  beforeEach(() => {
    uploads.length = 0;
    destroy.mockClear();
  });

  it('quita la carpeta vacía de un anuncio; si no existe no falla y si tiene archivos avisa', async () => {
    deleteFolder.mockResolvedValueOnce({});
    await storage.removeEmptyFolder('properties/a1');
    expect(deleteFolder).toHaveBeenCalledWith('nido-test/properties/a1');
    deleteFolder.mockRejectedValueOnce({ error: { http_code: 404 } });
    await expect(storage.removeEmptyFolder('properties/a1')).resolves.toBeUndefined();
    deleteFolder.mockRejectedValueOnce({ error: { http_code: 400, message: 'Folder is not empty' } });
    await expect(storage.removeEmptyFolder('properties/a1')).rejects.toThrow('Folder is not empty');
    await expect(storage.removeEmptyFolder('')).rejects.toThrow();
  });

  it('clasifica por extensión y guarda bajo la carpeta del entorno', () => {
    expect(storage.locate('properties/images/a.jpg')).toEqual({ publicId: 'nido-test/properties/images/a', resourceType: 'image', extension: '.jpg' });
    expect(storage.locate('properties/videos/b.mp4')).toMatchObject({ publicId: 'nido-test/properties/videos/b', resourceType: 'video' });
    expect(storage.locate('advertisers/documents/c.pdf')).toMatchObject({ publicId: 'nido-test/advertisers/documents/c.pdf', resourceType: 'raw' });
    expect(() => storage.locate('../fuera.jpg')).toThrow();
  });

  it('sube las fotos públicas como upload y los documentos privados como authenticated', async () => {
    await storage.save('properties/images/a.jpg', Buffer.from('x'), FileVisibility.public);
    await storage.save('advertisers/documents/c.pdf', Buffer.from('y'), FileVisibility.private);
    expect(uploads[0].options).toMatchObject({ public_id: 'nido-test/properties/images/a', asset_folder: 'nido-test/properties/images', resource_type: 'image', type: 'upload', overwrite: false });
    expect(uploads[1].options).toMatchObject({ public_id: 'nido-test/advertisers/documents/c.pdf', resource_type: 'raw', type: 'authenticated' });
  });

  it('genera URLs públicas optimizadas (f_auto, q_auto) por https', () => {
    expect(storage.publicUrl('properties/images/a.jpg')).toBe('https://res.cloudinary.com/demo-cloud/image/upload/f_auto,q_auto/v1/nido-test/properties/images/a');
    expect(storage.publicUrl('properties/videos/b.mp4')).toBe('https://res.cloudinary.com/demo-cloud/video/upload/v1/nido-test/properties/videos/b.mp4');
  });

  it('lee los privados con una URL firmada (que nunca sale al cliente)', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('contenido'));
    const stream = await storage.read('advertisers/documents/c.pdf', FileVisibility.private);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toMatch(/^https:\/\/api\.cloudinary\.com\/v1_1\/demo-cloud\/raw\/download\?/);
    const params = new URL(url).searchParams;
    expect(params.get('public_id')).toBe('nido-test/advertisers/documents/c.pdf');
    expect(params.get('type')).toBe('authenticated');
    expect(params.get('signature')).toMatch(/^[a-f0-9]{40}$/);
    expect(Number(params.get('expires_at'))).toBeGreaterThan(Date.now() / 1000);
    expect(url).not.toContain('secreto');
    expect(stream).toBeInstanceOf(Readable);
    fetchMock.mockRestore();
  });

  it('responde FILE_NOT_FOUND si Cloudinary no tiene el archivo', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('no', { status: 404 }));
    await expect(storage.read('properties/images/x.png', FileVisibility.public)).rejects.toMatchObject({ status: 404 });
    fetchMock.mockRestore();
  });

  it('borra con el mismo tipo de entrega e invalida la caché de la CDN', async () => {
    await storage.delete('advertisers/documents/c.pdf', FileVisibility.private);
    expect(destroy).toHaveBeenCalledWith('nido-test/advertisers/documents/c.pdf', { resource_type: 'raw', type: 'authenticated', invalidate: true });
  });

  it('firma una subida directa que fija destino, formatos y prohíbe sobrescribir', () => {
    const ticket = storage.createDirectUpload('properties/videos/v.mp4', FileVisibility.public, ['mp4', 'webm', 'mov']);
    expect(ticket.url).toBe('https://api.cloudinary.com/v1_1/demo-cloud/video/upload');
    expect(ticket.fields).toMatchObject({ public_id: 'nido-test/properties/videos/v', asset_folder: 'nido-test/properties/videos', type: 'upload', overwrite: 'false', allowed_formats: 'mp4,webm,mov', api_key: '123' });
    expect(ticket.fields).not.toHaveProperty('api_secret');
    expect(JSON.stringify(ticket)).not.toContain('secreto');
    // La firma corresponde exactamente a esos parámetros (Cloudinary rechaza cualquier cambio).
    const { api_key: _key, signature, ...signed } = ticket.fields;
    const { v2 } = jest.requireActual('cloudinary');
    expect(signature).toBe(v2.utils.api_sign_request(signed, 'secreto'));
    expect(Date.parse(ticket.expiresAt) - Date.now()).toBeGreaterThan(3500_000);
  });

  it('inspecciona el archivo real subido y devuelve null si no existe', async () => {
    resource.mockResolvedValueOnce({ bytes: 1234, format: 'MP4' });
    await expect(storage.inspect('properties/videos/v.mp4', FileVisibility.public)).resolves.toEqual({ bytes: 1234, format: 'mp4' });
    expect(resource).toHaveBeenCalledWith('nido-test/properties/videos/v', { resource_type: 'video', type: 'upload' });
    resource.mockRejectedValueOnce({ error: { http_code: 404 } });
    await expect(storage.inspect('properties/videos/x.mp4', FileVisibility.public)).resolves.toBeNull();
  });
});
