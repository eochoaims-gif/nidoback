import { FileVisibility } from '../../generated/prisma/client';
import { FilesService } from './files.service';
import { StorageProvider, type DirectUploadTicket, type StoredObjectInfo } from './storage.provider';
import { propertyMediaPolicy } from './upload-policies';

class FakeStorage extends StorageProvider {
  objects = new Map<string, StoredObjectInfo>();
  deleted: string[] = [];
  save = jest.fn();
  read = jest.fn();
  async delete(key: string): Promise<void> {
    this.deleted.push(key);
    this.objects.delete(key);
  }
  removeEmptyFolder = jest.fn();
  publicUrl(key: string): string {
    return `https://cdn/${key}`;
  }
  override createDirectUpload(key: string): DirectUploadTicket {
    return { url: 'https://upload', fields: { key }, expiresAt: new Date(Date.now() + 3600_000).toISOString() };
  }
  override async inspect(key: string): Promise<StoredObjectInfo | null> {
    return this.objects.get(key) ?? null;
  }
}

const policy = propertyMediaPolicy('video', 'anuncio-1');
const declared = { fileName: 'tour.mp4', mimeType: 'video/mp4', size: 5_000_000 };

function setup() {
  const storage = new FakeStorage();
  const created: unknown[] = [];
  const prisma = {
    storedFile: {
      count: jest.fn(async () => 0),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => (created.push(data), { id: 'f1', ...data })),
    },
  };
  const config = { get: () => 'x'.repeat(48) };
  const files = new FilesService(prisma as never, storage, {} as never, config as never);
  return { files, storage, prisma, created };
}

describe('FilesService: subida directa', () => {
  it('rechaza lo declarado fuera de la política antes de firmar', () => {
    const { files } = setup();
    expect(() => files.createDirectUpload('u1', policy, { ...declared, size: 200 * 1024 * 1024 }, 'ctx')).toThrow(expect.objectContaining({ status: 413 }));
    expect(() => files.createDirectUpload('u1', policy, { ...declared, mimeType: 'image/png' }, 'ctx')).toThrow(expect.objectContaining({ status: 415 }));
  });

  it('confirma con el tamaño y formato REALES y guarda el registro', async () => {
    const { files, storage, created } = setup();
    const { upload, uploadToken } = files.createDirectUpload('u1', policy, declared, 'ctx');
    const key = upload.fields.key;
    expect(key).toMatch(/^properties\/anuncio-1\/videos\/[0-9a-f-]{36}\.mp4$/);
    storage.objects.set(key, { bytes: 4_321_000, format: 'mp4' });

    const file = await files.completeDirectUpload('u1', policy, uploadToken, 'ctx');
    expect(file).toMatchObject({ storageKey: key, mimeType: 'video/mp4', size: 4_321_000, originalName: 'tour.mp4', visibility: FileVisibility.public });
    expect(created).toHaveLength(1);
  });

  it('el token solo sirve a su dueño, en su contexto y sin manipular', async () => {
    const { files, storage } = setup();
    const { upload, uploadToken } = files.createDirectUpload('u1', policy, declared, 'ctx');
    storage.objects.set(upload.fields.key, { bytes: 10, format: 'mp4' });
    await expect(files.completeDirectUpload('otro', policy, uploadToken, 'ctx')).rejects.toMatchObject({ status: 400 });
    await expect(files.completeDirectUpload('u1', policy, uploadToken, 'otro-anuncio')).rejects.toMatchObject({ status: 400 });
    await expect(files.completeDirectUpload('u1', propertyMediaPolicy('video', 'anuncio-2'), uploadToken, 'ctx')).rejects.toMatchObject({ status: 400 });
    const [payload, mac] = uploadToken.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), o: 'u2' })).toString('base64url');
    await expect(files.completeDirectUpload('u2', policy, `${forged}.${mac}`, 'ctx')).rejects.toMatchObject({ status: 400 });
  });

  it('borra del proveedor un archivo que no cumple (tamaño o formato reales)', async () => {
    const { files, storage, created } = setup();
    const big = files.createDirectUpload('u1', policy, declared, 'ctx');
    storage.objects.set(big.upload.fields.key, { bytes: 150 * 1024 * 1024, format: 'mp4' });
    await expect(files.completeDirectUpload('u1', policy, big.uploadToken, 'ctx')).rejects.toMatchObject({ status: 413 });
    expect(storage.deleted).toContain(big.upload.fields.key);

    const wrong = files.createDirectUpload('u1', policy, declared, 'ctx');
    storage.objects.set(wrong.upload.fields.key, { bytes: 10, format: 'avi' });
    await expect(files.completeDirectUpload('u1', policy, wrong.uploadToken, 'ctx')).rejects.toMatchObject({ status: 415 });
    expect(storage.deleted).toContain(wrong.upload.fields.key);
    expect(created).toHaveLength(0);
  });

  it('si no se subió nada, o ya se confirmó, no guarda nada', async () => {
    const { files, storage, prisma } = setup();
    const { upload, uploadToken } = files.createDirectUpload('u1', policy, declared, 'ctx');
    await expect(files.completeDirectUpload('u1', policy, uploadToken, 'ctx')).rejects.toMatchObject({ status: 400 });
    storage.objects.set(upload.fields.key, { bytes: 10, format: 'mp4' });
    prisma.storedFile.count.mockResolvedValueOnce(1);
    await expect(files.completeDirectUpload('u1', policy, uploadToken, 'ctx')).rejects.toMatchObject({ status: 409 });
  });
});
