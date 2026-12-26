import 'reflect-metadata';
import { productionIssues, validateEnv } from './env.validation';

const base = {
  DATABASE_URL: 'postgres://x',
  JWT_ACCESS_SECRET: 'q'.repeat(40),
};

describe('validateEnv (producción)', () => {
  it('en desarrollo acepta http://localhost', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'development' })).not.toThrow();
  });

  it('en producción exige https, sin comodines ni secretos de ejemplo', () => {
    const env = validateEnv({ ...base, NODE_ENV: 'development', CORS_ORIGINS: 'http://nido.ch,*' });
    const issues = productionIssues({ ...env, NODE_ENV: 'production', JWT_ACCESS_SECRET: 'change-me-to-a-random-secret-of-at-least-32-chars' });
    expect(issues.join(' ')).toMatch(/comodines/);
    expect(issues.join(' ')).toMatch(/https/);
    expect(issues.join(' ')).toMatch(/JWT_ACCESS_SECRET/);
  });

  it('en producción arranca con una configuración segura', () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://nido.ch,https://www.nido.ch',
        PASSWORD_RESET_URL: 'https://nido.ch/{locale}/restablecer-contrasena',
        PUBLIC_MEDIA_BASE_URL: 'https://api.nido.ch/media',
      }),
    ).not.toThrow();
  });
});

describe('almacenamiento en Cloudinary', () => {
  const { cloudinaryCredentials, storageIssues } = jest.requireActual('./env.validation') as typeof import('./env.validation');
  const env = (extra: Record<string, string>) => ({ STORAGE_DRIVER: 'cloudinary', ...extra }) as never;

  it('acepta CLOUDINARY_URL completa o las tres variables', () => {
    expect(storageIssues(env({ CLOUDINARY_URL: 'cloudinary://123:abc@nube' }))).toEqual([]);
    expect(cloudinaryCredentials(env({ CLOUDINARY_URL: 'cloudinary://123:abc@nube' }))).toEqual({ cloudName: 'nube', apiKey: '123', apiSecret: 'abc' });
    expect(storageIssues(env({ CLOUDINARY_CLOUD_NAME: 'nube', CLOUDINARY_API_KEY: '123', CLOUDINARY_API_SECRET: 'abc' }))).toEqual([]);
  });

  it('rechaza la plantilla sin rellenar, otro protocolo o credenciales incompletas', () => {
    expect(storageIssues(env({ CLOUDINARY_URL: 'cloudinary://123:<your_api_secret>@nube' }))).toHaveLength(1);
    expect(storageIssues(env({ CLOUDINARY_URL: 'https://123:abc@nube' }))).toHaveLength(1);
    expect(storageIssues(env({ CLOUDINARY_CLOUD_NAME: 'nube', CLOUDINARY_API_KEY: '123' }))).toEqual([expect.stringContaining('CLOUDINARY_API_SECRET')]);
  });

  it('no exige nada con el disco local', () => {
    expect(storageIssues({ STORAGE_DRIVER: 'local' } as never)).toEqual([]);
  });
});

describe('pagos', () => {
  const production = {
    ...base,
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://nido.ch',
    PASSWORD_RESET_URL: 'https://nido.ch/{locale}/restablecer-contrasena',
    PUBLIC_MEDIA_BASE_URL: 'https://api.nido.ch/media',
  };

  it('por defecto no hay proveedor, y producción arranca sin definir nada', () => {
    expect(validateEnv(production).PAYMENT_DRIVER).toBe('none');
  });

  it('el proveedor simulado solo se admite fuera de producción', () => {
    expect(validateEnv({ ...base, NODE_ENV: 'development', PAYMENT_DRIVER: 'fake' }).PAYMENT_DRIVER).toBe('fake');
    expect(() => validateEnv({ ...production, PAYMENT_DRIVER: 'fake', PAYMENT_RETURN_URL: 'https://nido.ch/{locale}/x' })).toThrow(/simula los pagos/);
  });

  it('rechaza un proveedor desconocido o una página de vuelta no válida', () => {
    expect(() => validateEnv({ ...base, PAYMENT_DRIVER: 'otro' })).toThrow(/PAYMENT_DRIVER/);
    expect(() => validateEnv({ ...base, PAYMENT_RETURN_URL: 'javascript:alert(1)' })).toThrow(/PAYMENT_RETURN_URL/);
  });
});
