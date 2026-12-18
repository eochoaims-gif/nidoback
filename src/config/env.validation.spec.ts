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
