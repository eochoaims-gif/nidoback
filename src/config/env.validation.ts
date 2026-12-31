import { plainToInstance } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, MinLength, validateSync } from 'class-validator';

/** Variables de entorno validadas al arrancar: la API no inicia con una configuración insegura. */
export class EnvironmentVariables {
  @IsIn(['development', 'production', 'test'])
  NODE_ENV: 'development' | 'production' | 'test' = 'development';

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 4000;

  /** Orígenes del frontend separados por comas (CORS y cookie de refresco). */
  @IsString()
  CORS_ORIGINS: string = 'http://localhost:3000';

  @IsString()
  @MinLength(1)
  DATABASE_URL!: string;

  @IsString()
  @MinLength(32, { message: 'JWT_ACCESS_SECRET debe tener al menos 32 caracteres.' })
  JWT_ACCESS_SECRET!: string;

  @IsString()
  JWT_ACCESS_TTL: string = '15m';

  @IsString()
  JWT_ISSUER: string = 'nido-api';

  @IsString()
  JWT_AUDIENCE: string = 'nido-web';

  @IsInt()
  @Min(1)
  @Max(365)
  REFRESH_TOKEN_TTL_DAYS: number = 30;

  /** Dominio de las cookies si API y web usan subdominios distintos (p. ej. ".nido.ch"). Vacío en local. */
  @IsOptional()
  @IsString()
  COOKIE_DOMAIN?: string;

  /**
   * Proxies de confianza delante de la API en producción (Express `trust proxy`): cuántas entradas de
   * X-Forwarded-For, contando desde la derecha, añaden proxies propios. Determina la IP real del cliente
   * para el límite de peticiones y los registros. Demasiado alto permite falsear la IP; demasiado bajo
   * hace que todos los usuarios compartan la IP de un proxy.
   */
  @IsInt()
  @Min(0)
  @Max(10)
  TRUST_PROXY_HOPS: number = 1;

  /** Monitorización de errores (opcional). Vacío = desactivada. */
  @IsOptional()
  @IsString()
  SENTRY_DSN?: string;

  /** Nombre del entorno en el panel de monitorización (por defecto, NODE_ENV). */
  @IsOptional()
  @IsString()
  SENTRY_ENVIRONMENT?: string;

  /** ID de cliente OAuth «Aplicación web» de Google Cloud (el mismo que usa el frontend). Vacío = acceso con Google desactivado. */
  @IsOptional()
  @IsString()
  @Matches(/^$|^[\w-]+\.apps\.googleusercontent\.com$/, { message: 'GOOGLE_CLIENT_ID debe terminar en .apps.googleusercontent.com.' })
  GOOGLE_CLIENT_ID?: string;

  @IsIn(['local', 'cloudinary'])
  STORAGE_DRIVER: 'local' | 'cloudinary' = 'local';

  /** Solo con STORAGE_DRIVER=cloudinary. Formato de Cloudinary: cloudinary://<api_key>:<api_secret>@<cloud_name>. */
  @IsOptional()
  @IsString()
  CLOUDINARY_URL?: string;

  /** Alternativa a CLOUDINARY_URL, por separado (Cloudinary → Settings → API Keys). */
  @IsOptional()
  @IsString()
  CLOUDINARY_CLOUD_NAME?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_KEY?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_SECRET?: string;

  /** Carpeta raíz en Cloudinary, para separar entornos (nido-dev, nido-prod…). */
  @IsString()
  CLOUDINARY_FOLDER: string = 'nido';

  @IsString()
  STORAGE_LOCAL_DIR: string = './storage';

  @IsString()
  PUBLIC_MEDIA_BASE_URL: string = 'http://localhost:4000/media';

  /** Driver de correo. `log` escribe los correos en consola (solo desarrollo). */
  @IsIn(['log'])
  MAIL_DRIVER: 'log' = 'log';

  @IsString()
  MAIL_FROM: string = 'Nido <no-reply@nido.local>';

  /**
   * Página del frontend que restablece la contraseña. `{locale}` se sustituye por el idioma
   * del usuario (es, en, de-CH, fr, it). El token se añade como fragmento (`#token=…`) para que no
   * llegue a los logs del servidor ni a la cabecera Referer.
   */
  @IsString()
  @Matches(/^https?:\/\/[^#]+$/, { message: 'PASSWORD_RESET_URL debe ser una URL http(s) sin fragmento.' })
  PASSWORD_RESET_URL: string = 'http://localhost:3000/{locale}/restablecer-contrasena';

  @IsInt()
  @Min(5)
  @Max(1440)
  PASSWORD_RESET_TTL_MINUTES: number = 30;

  /**
   * Web Push (avisos con Nido cerrado). Genere el par con `pnpm exec web-push generate-vapid-keys`.
   * Vacías = push desactivado. No cambie las claves en producción: invalidaría las suscripciones.
   */
  @IsOptional()
  @IsString()
  VAPID_PUBLIC_KEY?: string;

  @IsOptional()
  @IsString()
  VAPID_PRIVATE_KEY?: string;

  /** Contacto del remitente para los servicios de push: `mailto:` o URL `https://`. */
  @IsString()
  @Matches(/^(mailto:\S+@\S+|https:\/\/\S+)$/, { message: 'VAPID_SUBJECT debe ser mailto:correo o una URL https://.' })
  VAPID_SUBJECT: string = 'mailto:no-reply@nido.local';

  /** Proveedor de pagos. `none` = no se puede comprar; `fake` lo simula y se rechaza en producción. */
  @IsIn(['none', 'fake'])
  PAYMENT_DRIVER: 'none' | 'fake' = 'none';

  /** Página del frontend a la que se vuelve tras pagar. `{locale}` es el idioma del usuario; se añade `?order=<id>`. */
  @IsString()
  @Matches(/^https?:\/\/[^#]+$/, { message: 'PAYMENT_RETURN_URL debe ser una URL http(s) sin fragmento.' })
  PAYMENT_RETURN_URL: string = 'http://localhost:3000/{locale}/dashboard/compras';
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, { enableImplicitConversion: true });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    const details = errors.flatMap((error) => Object.values(error.constraints ?? {})).join('\n - ');
    throw new Error(`Configuración de entorno no válida:\n - ${details}`);
  }
  const push = pushIssues(validated);
  if (push.length > 0) {
    throw new Error(`Configuración de Web Push incompleta:\n - ${push.join('\n - ')}`);
  }
  const storage = storageIssues(validated);
  if (storage.length > 0) {
    throw new Error(`Configuración de almacenamiento incompleta:\n - ${storage.join('\n - ')}`);
  }
  const insecure = productionIssues(validated);
  if (insecure.length > 0) {
    throw new Error(`Configuración insegura para producción:\n - ${insecure.join('\n - ')}`);
  }
  return validated;
}

/**
 * En producción no se arranca con configuraciones inseguras (OWASP API8: configuración incorrecta).
 * En desarrollo no se aplica para poder usar http://localhost.
 */
export function productionIssues(env: EnvironmentVariables): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const issues: string[] = [];
  const origins = parseOrigins(env.CORS_ORIGINS);
  if (origins.length === 0) issues.push('CORS_ORIGINS no puede estar vacío.');
  if (origins.some((origin) => origin === '*' || origin.includes('*'))) issues.push('CORS_ORIGINS no admite comodines (*).');
  if (origins.some((origin) => !origin.startsWith('https://'))) issues.push('CORS_ORIGINS solo admite orígenes https://.');
  if (/change-me|example|secret/i.test(env.JWT_ACCESS_SECRET)) issues.push('JWT_ACCESS_SECRET parece un valor de ejemplo: genere uno aleatorio.');
  if (!env.PASSWORD_RESET_URL.startsWith('https://')) issues.push('PASSWORD_RESET_URL debe usar https://.');
  if (!env.PUBLIC_MEDIA_BASE_URL.startsWith('https://')) issues.push('PUBLIC_MEDIA_BASE_URL debe usar https://.');
  if (env.PAYMENT_DRIVER === 'fake') issues.push('PAYMENT_DRIVER=fake simula los pagos: use none o un proveedor real.');
  if (env.PAYMENT_DRIVER !== 'none' && !env.PAYMENT_RETURN_URL.startsWith('https://')) issues.push('PAYMENT_RETURN_URL debe usar https://.');
  return issues;
}

/** Las dos claves VAPID van juntas; en producción el contacto debe ser real. */
export function pushIssues(env: EnvironmentVariables): string[] {
  const hasPublic = Boolean(env.VAPID_PUBLIC_KEY?.trim());
  const hasPrivate = Boolean(env.VAPID_PRIVATE_KEY?.trim());
  if (!hasPublic && !hasPrivate) return [];
  if (hasPublic !== hasPrivate) return ['VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY deben definirse juntas.'];
  if (env.NODE_ENV === 'production' && env.VAPID_SUBJECT.endsWith('.local')) {
    return ['VAPID_SUBJECT debe ser un contacto real en producción (mailto:soporte@su-dominio).'];
  }
  return [];
}

export function parseOrigins(value: string): string[] {
  return value.split(',').map((origin) => origin.trim()).filter(Boolean);
}

/** Con Cloudinary hacen falta las tres credenciales (no se arranca a medias y falla en la primera subida). */
export function storageIssues(env: EnvironmentVariables): string[] {
  if (env.STORAGE_DRIVER !== 'cloudinary') return [];
  if (env.CLOUDINARY_URL?.trim()) {
    return cloudinaryCredentials(env) ? [] : ['CLOUDINARY_URL no es válida (cloudinary://<api_key>:<api_secret>@<cloud_name>).'];
  }
  return (['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'] as const)
    .filter((name) => !env[name]?.trim())
    .map((name) => `${name} es obligatoria con STORAGE_DRIVER=cloudinary (o defina CLOUDINARY_URL).`);
}

/** Credenciales de Cloudinary desde CLOUDINARY_URL o desde las tres variables. `null` si faltan o tienen marcadores <…>. */
export function cloudinaryCredentials(
  env: Pick<EnvironmentVariables, 'CLOUDINARY_URL' | 'CLOUDINARY_CLOUD_NAME' | 'CLOUDINARY_API_KEY' | 'CLOUDINARY_API_SECRET'>,
): { cloudName: string; apiKey: string; apiSecret: string } | null {
  let credentials = { cloudName: env.CLOUDINARY_CLOUD_NAME ?? '', apiKey: env.CLOUDINARY_API_KEY ?? '', apiSecret: env.CLOUDINARY_API_SECRET ?? '' };
  if (env.CLOUDINARY_URL?.trim()) {
    try {
      const url = new URL(env.CLOUDINARY_URL.trim());
      if (url.protocol !== 'cloudinary:') return null;
      credentials = { cloudName: url.hostname, apiKey: decodeURIComponent(url.username), apiSecret: decodeURIComponent(url.password) };
    } catch {
      return null;
    }
  }
  const values = Object.values(credentials).map((value) => value.trim());
  return values.every((value) => value && !/[<>]/.test(value)) ? credentials : null;
}
