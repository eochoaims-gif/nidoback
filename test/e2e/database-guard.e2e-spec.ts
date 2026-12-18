import { parse } from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BACKEND_ROOT, resolveE2eDatabaseUrl } from './setup/e2e-database';

/** La protección que impide vaciar una base que no sea de pruebas. No se conecta a ninguna base. */
describe('Protección de la base de datos e2e', () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
  });

  const devEnvFile = join(BACKEND_ROOT, '.env');
  const devUrl = existsSync(devEnvFile) ? parse(readFileSync(devEnvFile)).DATABASE_URL : undefined;

  (devUrl ? it : it.skip)('se niega a usar la base de desarrollo de .env, aunque se permitan bases remotas', () => {
    process.env.E2E_DATABASE_URL = devUrl;
    process.env.E2E_ALLOW_REMOTE_DB = 'true';
    expect(() => resolveE2eDatabaseUrl()).toThrow(/misma base que DATABASE_URL/);
  });

  it('se niega aunque cambien los parámetros o se escriba 127.0.0.1 en vez de localhost', () => {
    process.env.E2E_ENV_APPLIED = '';
    process.env.DATABASE_URL = 'postgresql://nido:nido@localhost:5432/nido?schema=public';
    process.env.E2E_DATABASE_URL = 'postgresql://otro:clave@127.0.0.1/nido?sslmode=disable';
    expect(() => resolveE2eDatabaseUrl()).toThrow(/misma base/);
  });

  it('se niega a usar una base remota salvo autorización explícita', () => {
    process.env.E2E_DATABASE_URL = 'postgresql://u:p@db.example.com:5432/nido_e2e';
    expect(() => resolveE2eDatabaseUrl()).toThrow(/no es local/);
    process.env.E2E_ALLOW_REMOTE_DB = 'true';
    expect(resolveE2eDatabaseUrl()).toBe('postgresql://u:p@db.example.com:5432/nido_e2e');
  });

  it('exige una URL explícita (nunca usa DATABASE_URL como alternativa)', () => {
    process.env.E2E_DATABASE_URL = '';
    expect(() => resolveE2eDatabaseUrl()).toThrow(/Falta E2E_DATABASE_URL/);
  });
});
