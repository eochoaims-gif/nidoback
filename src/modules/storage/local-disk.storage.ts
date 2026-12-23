import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileVisibility } from '../../generated/prisma/client';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import type { EnvironmentVariables } from '../../config/env.validation';
import { StorageProvider } from './storage.provider';

/** Guarda en `<STORAGE_LOCAL_DIR>/public` (servido en /media) y `<STORAGE_LOCAL_DIR>/private` (nunca servido). */
@Injectable()
export class LocalDiskStorage extends StorageProvider {
  private readonly root: string;
  private readonly baseUrl: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    super();
    this.root = resolve(config.get('STORAGE_LOCAL_DIR', { infer: true }));
    this.baseUrl = config.get('PUBLIC_MEDIA_BASE_URL', { infer: true }).replace(/\/+$/, '');
  }

  static publicDir(rootDir: string): string {
    return resolve(rootDir, 'public');
  }

  async save(key: string, data: Buffer, visibility: FileVisibility): Promise<void> {
    const path = this.pathFor(key, visibility);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data, { flag: 'wx' });
  }

  async read(key: string, visibility: FileVisibility): Promise<Readable> {
    const path = this.pathFor(key, visibility);
    try {
      await stat(path);
    } catch {
      throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'Archivo no encontrado.' });
    }
    return createReadStream(path);
  }

  async delete(key: string, visibility: FileVisibility): Promise<void> {
    await rm(this.pathFor(key, visibility), { force: true });
  }

  async removeEmptyFolder(folder: string): Promise<void> {
    for (const visibility of Object.values(FileVisibility)) await this.pruneEmpty(this.pathFor(folder, visibility));
  }

  /** Devuelve si la carpeta ha desaparecido (o no existía). */
  private async pruneEmpty(path: string): Promise<boolean> {
    const entries = await readdir(path, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!entries) return true;
    let empty = true;
    for (const entry of entries) {
      if (!entry.isDirectory() || !(await this.pruneEmpty(resolve(path, entry.name)))) empty = false;
    }
    if (empty) await rmdir(path);
    return empty;
  }

  publicUrl(key: string): string {
    return `${this.baseUrl}/${key}`;
  }

  /** Evita path traversal aunque las claves se generen siempre en el servidor. */
  private pathFor(key: string, visibility: FileVisibility): string {
    const base = resolve(this.root, visibility);
    const path = resolve(base, key);
    if (!path.startsWith(base + sep)) throw new Error('Clave de almacenamiento no válida.');
    return path;
  }
}
