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

  @IsIn(['local'])
  STORAGE_DRIVER: 'local' = 'local';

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
   * del usuario (es, en, de-CH, fr). El token se añade como fragmento (`#token=…`) para que no
   * llegue a los logs del servidor ni a la cabecera Referer.
   */
  @IsString()
  @Matches(/^https?:\/\/[^#]+$/, { message: 'PASSWORD_RESET_URL debe ser una URL http(s) sin fragmento.' })
  PASSWORD_RESET_URL: string = 'http://localhost:3000/{locale}/restablecer-contrasena';

  @IsInt()
  @Min(5)
  @Max(1440)
  PASSWORD_RESET_TTL_MINUTES: number = 30;
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, { enableImplicitConversion: true });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    const details = errors.flatMap((error) => Object.values(error.constraints ?? {})).join('\n - ');
    throw new Error(`Configuración de entorno no válida:\n - ${details}`);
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
  return issues;
}

export function parseOrigins(value: string): string[] {
  return value.split(',').map((origin) => origin.trim()).filter(Boolean);
}
