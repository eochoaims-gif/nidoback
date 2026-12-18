import 'dotenv/config';
import { defineConfig } from 'prisma/config';

/**
 * Configuración de la CLI de Prisma 7 (migraciones, seed, generate).
 * Prisma 7 ya no lee `.env` por sí solo: lo carga `dotenv/config`.
 * `DATABASE_URL` puede faltar en `prisma generate` (p. ej. en CI tras `pnpm install`), que no se conecta.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
