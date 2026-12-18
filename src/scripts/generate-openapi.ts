import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AppModule } from '../app.module';
import { API_PREFIX, createOpenApiDocument } from '../main';

/**
 * Genera `openapi/nido-api.json` sin arrancar el servidor ni conectar a la base de datos.
 * Uso: `pnpm openapi` (servidor por defecto: http://localhost:PORT; cámbielo con OPENAPI_SERVER_URL).
 */
async function generate(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'] });
  app.setGlobalPrefix(API_PREFIX);
  const port = app.get(ConfigService).get<number>('PORT') ?? 4000;
  const server = process.env.OPENAPI_SERVER_URL ?? `http://localhost:${port}`;
  const document = createOpenApiDocument(app, server);

  const target = resolve(__dirname, '../../openapi/nido-api.json');
  mkdirSync(resolve(target, '..'), { recursive: true });
  writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  process.stdout.write(`OpenAPI: ${Object.keys(document.paths).length} rutas → ${target}\n`);
  await app.close();
}

void generate().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
