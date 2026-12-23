/**
 * Comprueba el almacenamiento configurado (STORAGE_DRIVER) de punta a punta, sin tocar la base de datos:
 * sube una imagen pública y un PDF privado, los vuelve a leer, comprueba la URL pública y los borra.
 *
 *   pnpm storage:check
 *
 * Todo va bajo `_healthcheck/` y se borra al terminar. No imprime credenciales.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { storageIssues, type EnvironmentVariables } from '../config/env.validation';
import { FileVisibility } from '../generated/prisma/client';
import { CloudinaryStorage } from '../modules/storage/cloudinary.storage';
import { LocalDiskStorage } from '../modules/storage/local-disk.storage';
import type { StorageProvider } from '../modules/storage/storage.provider';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n% comprobación de almacenamiento de Nido\n%%EOF\n');

async function toBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

async function main(): Promise<number> {
  // Solo las variables de almacenamiento (tsx no emite los metadatos que usa validateEnv para convertir números).
  const read = (name: string, fallback = '') => process.env[name]?.trim() || fallback;
  const env = {
    STORAGE_DRIVER: read('STORAGE_DRIVER', 'local') as EnvironmentVariables['STORAGE_DRIVER'],
    STORAGE_LOCAL_DIR: read('STORAGE_LOCAL_DIR', './storage'),
    PUBLIC_MEDIA_BASE_URL: read('PUBLIC_MEDIA_BASE_URL', 'http://localhost:4000/media'),
    CLOUDINARY_URL: read('CLOUDINARY_URL') || undefined,
    CLOUDINARY_CLOUD_NAME: read('CLOUDINARY_CLOUD_NAME') || undefined,
    CLOUDINARY_API_KEY: read('CLOUDINARY_API_KEY') || undefined,
    CLOUDINARY_API_SECRET: read('CLOUDINARY_API_SECRET') || undefined,
    CLOUDINARY_FOLDER: read('CLOUDINARY_FOLDER', 'nido'),
  } as EnvironmentVariables;
  if (!['local', 'cloudinary'].includes(env.STORAGE_DRIVER)) throw new Error('STORAGE_DRIVER debe ser local o cloudinary.');
  const issues = storageIssues(env);
  if (issues.length) throw new Error(issues.join(' '));
  const config = { get: (key: keyof EnvironmentVariables) => env[key] } as never;
  const storage: StorageProvider = env.STORAGE_DRIVER === 'cloudinary' ? new CloudinaryStorage(config) : new LocalDiskStorage(config);
  console.log(`Almacenamiento: ${env.STORAGE_DRIVER}${env.STORAGE_DRIVER === 'cloudinary' ? ` (carpeta ${env.CLOUDINARY_FOLDER})` : ''}`);

  const id = randomUUID();
  const folder = `_healthcheck/${id}`;
  const image = `${folder}/images/${id}.png`;
  const document = `${folder}/documents/${id}.pdf`;
  let failures = 0;
  const check = async (name: string, action: () => Promise<boolean>) => {
    try {
      const ok = await action();
      console.log(`${ok ? '✔' : '✗'} ${name}`);
      if (!ok) failures++;
    } catch (error) {
      failures++;
      console.log(`✗ ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  try {
    await check('subir imagen pública', async () => (await storage.save(image, PNG, FileVisibility.public), true));
    await check('subir documento privado', async () => (await storage.save(document, PDF, FileVisibility.private), true));
    await check('leer imagen pública (original intacto)', async () => (await toBuffer(await storage.read(image, FileVisibility.public))).equals(PNG));
    await check('leer documento privado', async () => (await toBuffer(await storage.read(document, FileVisibility.private))).equals(PDF));
    if (env.STORAGE_DRIVER === 'cloudinary') {
      const url = storage.publicUrl(image);
      await check(`URL pública accesible (${new URL(url).host})`, async () => (await fetch(url)).ok);
      await check('el documento privado NO es accesible sin firma', async () => {
        const unsigned = storage.publicUrl(document).replace('/raw/upload/', '/raw/authenticated/');
        return !(await fetch(unsigned)).ok;
      });
    }
  } finally {
    await check('borrar archivos de prueba', async () => {
      await storage.delete(image, FileVisibility.public);
      await storage.delete(document, FileVisibility.private);
      return true;
    });
    await check('quitar la carpeta vacía', async () => (await storage.removeEmptyFolder(folder), true));
  }
  console.log(failures ? `\n${failures} comprobación(es) fallida(s).` : '\nAlmacenamiento correcto.');
  return failures ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
