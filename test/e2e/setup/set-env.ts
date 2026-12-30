import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveE2eDatabaseUrl } from './e2e-database';

/** Origen del frontend permitido en las pruebas (CORS y TrustedOriginGuard). */
export const E2E_ORIGIN = 'http://localhost:3000';

// Se ejecuta antes de cada archivo e2e: entorno aislado, sin depender de los valores de `.env`.
// Las variables del entorno tienen prioridad sobre `.env` en @nestjs/config.
Object.assign(process.env, {
  NODE_ENV: 'test',
  E2E_ENV_APPLIED: 'true',
  DATABASE_URL: resolveE2eDatabaseUrl(),
  JWT_ACCESS_SECRET: randomBytes(48).toString('base64url'),
  CORS_ORIGINS: E2E_ORIGIN,
  STORAGE_DRIVER: 'local',
  STORAGE_LOCAL_DIR: mkdtempSync(join(tmpdir(), 'nido-e2e-')),
  PUBLIC_MEDIA_BASE_URL: 'http://localhost:4000/media',
  MAIL_DRIVER: 'log',
  // Web Push desactivado aunque `.env` tenga claves.
  GOOGLE_CLIENT_ID: 'nido-e2e.apps.googleusercontent.com',
  VAPID_PUBLIC_KEY: '',
  VAPID_PRIVATE_KEY: '',
  PAYMENT_DRIVER: 'fake',
  PAYMENT_RETURN_URL: `${E2E_ORIGIN}/{locale}/dashboard/compras`,
  PASSWORD_RESET_URL: `${E2E_ORIGIN}/{locale}/restablecer-contrasena`,
});
delete process.env.COOKIE_DOMAIN;
