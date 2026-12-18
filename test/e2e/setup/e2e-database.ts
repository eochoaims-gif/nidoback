import { config as loadEnv, parse } from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Raíz de nido-backend. */
export const BACKEND_ROOT = resolve(__dirname, '..', '..', '..');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function databaseKey(raw: string): string {
  const url = new URL(raw);
  const host = LOCAL_HOSTS.has(url.hostname) ? 'localhost' : url.hostname.toLowerCase();
  return `${host}:${url.port || '5432'}${url.pathname}?schema=${url.searchParams.get('schema') ?? 'public'}`;
}

/**
 * URL de la base de datos de las pruebas e2e (`E2E_DATABASE_URL`, en el entorno o en `.env.e2e`).
 * Las pruebas VACÍAN todas las tablas, así que se niega a continuar si:
 *  - no está definida (nunca se usa `DATABASE_URL` como alternativa);
 *  - apunta a la misma base que `DATABASE_URL` (la de desarrollo, en `.env` o en el entorno);
 *  - no es local, salvo `E2E_ALLOW_REMOTE_DB=true` (p. ej. un contenedor de CI).
 */
export function resolveE2eDatabaseUrl(): string {
  loadEnv({ path: join(BACKEND_ROOT, '.env.e2e'), quiet: true });
  const raw = process.env.E2E_DATABASE_URL?.trim();
  if (!raw) {
    throw new Error(
      'Falta E2E_DATABASE_URL. Cree una base SOLO para pruebas (p. ej. `pnpm exec prisma dev --name nido-e2e --detach`) ' +
        'y copie .env.e2e.example a .env.e2e con su URL.',
    );
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('E2E_DATABASE_URL no es una URL válida.');
  }
  if (!LOCAL_HOSTS.has(url.hostname) && process.env.E2E_ALLOW_REMOTE_DB !== 'true') {
    throw new Error('E2E_DATABASE_URL no es local. Si es una base desechable (CI), defina E2E_ALLOW_REMOTE_DB=true.');
  }

  const devEnvFile = join(BACKEND_ROOT, '.env');
  const devUrls = [
    // Tras set-env.ts, DATABASE_URL ya es la de pruebas: solo se compara la original.
    process.env.E2E_ENV_APPLIED === 'true' ? undefined : process.env.DATABASE_URL,
    existsSync(devEnvFile) ? parse(readFileSync(devEnvFile)).DATABASE_URL : undefined,
  ].filter((value): value is string => Boolean(value));
  for (const devUrl of devUrls) {
    if (devUrl === raw || databaseKey(devUrl) === databaseKey(raw)) {
      throw new Error('E2E_DATABASE_URL apunta a la misma base que DATABASE_URL. Las pruebas e2e la vaciarían: use otra base.');
    }
  }
  return raw;
}
