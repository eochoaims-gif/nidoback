import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { bodyParserErrors } from './common/middleware/body-parser-errors.middleware';
import { initErrorReporting } from './common/monitoring/error-reporting';
import { parseOrigins, type EnvironmentVariables } from './config/env.validation';
import { LocalDiskStorage } from './modules/storage/local-disk.storage';
import { REFRESH_COOKIE } from './modules/auth/refresh-cookie';

export const API_PREFIX = 'api/v1';

/** `rawBody`: la firma de los avisos de pago se comprueba sobre el cuerpo sin procesar. */
export const NEST_OPTIONS = { rawBody: true } as const;

/**
 * Documento OpenAPI de la API. Lo usan `/api/v1/docs` (desarrollo) y `pnpm openapi`,
 * que lo guarda en `openapi/nido-api.json` para importarlo en Postman, Insomnia o Swagger Editor.
 */
export function createOpenApiDocument(app: NestExpressApplication, serverUrl: string): OpenAPIObject {
  return SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Nido API')
      .setDescription(
        'API REST del marketplace inmobiliario Nido (Suiza). Precios en CHF.\n\n' +
          '**Autenticación:** `POST /auth/login` devuelve `accessToken` (pulse *Authorize* y péguelo como Bearer) ' +
          'y deja la cookie HttpOnly `nido_refresh` para `POST /auth/refresh`. Las rutas con cookie exigen la cabecera ' +
          '`Origin` de un origen permitido (CORS_ORIGINS).\n\n' +
          '**Errores:** `{ "error": { "code", "message", "details" } }`.',
      )
      .setVersion('0.1.0')
      .addServer(serverUrl)
      .addBearerAuth()
      .addCookieAuth(REFRESH_COOKIE)
      .build(),
  );
}

export async function configureApp(app: NestExpressApplication): Promise<void> {
  const config = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);
  const isProduction = config.get('NODE_ENV', { infer: true }) === 'production';

  app.setGlobalPrefix(API_PREFIX);
  if (isProduction) app.set('trust proxy', config.get('TRUST_PROXY_HOPS', { infer: true }));
  app.disable('x-powered-by');

  // `same-site` permite que el frontend (otro puerto/subdominio del mismo sitio) muestre las imágenes de /media.
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser());
  // Límite explícito del cuerpo JSON/formulario (OWASP API4). Los archivos van por multipart con sus propios límites.
  app.useBodyParser('json', { limit: '100kb' });
  app.useBodyParser('urlencoded', { limit: '100kb', extended: false });
  app.use(bodyParserErrors);
  app.enableCors({
    origin: parseOrigins(config.get('CORS_ORIGINS', { infer: true })),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // Last-Event-ID: el stream de notificaciones reenvía lo perdido al reconectar.
    allowedHeaders: ['Content-Type', 'Authorization', 'Last-Event-ID'],
    maxAge: 600,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      stopAtFirstError: false,
    }),
  );

  // Solo los archivos `public` se sirven como estáticos; los privados exigen endpoints autenticados.
  app.useStaticAssets(LocalDiskStorage.publicDir(config.get('STORAGE_LOCAL_DIR', { infer: true })), {
    prefix: '/media',
    index: false,
    dotfiles: 'deny',
    fallthrough: false,
    maxAge: '7d',
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  });

  if (!isProduction) {
    const port = config.get('PORT', { infer: true });
    const document = createOpenApiDocument(app, `http://localhost:${port}`);
    SwaggerModule.setup(`${API_PREFIX}/docs`, app, document, { swaggerOptions: { persistAuthorization: true } });
  }
  app.enableShutdownHooks();
}

async function bootstrap(): Promise<void> {
  // Antes de crear la app; `process.env` ya incluye `.env` (ConfigModule lo carga al importar AppModule).
  if (initErrorReporting()) Logger.log('Monitorización de errores activa (SENTRY_DSN).', 'Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, NEST_OPTIONS);
  await configureApp(app);
  const port = app.get(ConfigService).get<number>('PORT') ?? 4000;
  await app.listen(port);
  Logger.log(`Nido API en http://localhost:${port}/${API_PREFIX} (docs: /${API_PREFIX}/docs)`, 'Bootstrap');
}

if (require.main === module) {
  void bootstrap();
}
