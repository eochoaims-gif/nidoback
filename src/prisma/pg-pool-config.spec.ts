import { pgPoolConfig } from './pg-pool-config';

describe('pgPoolConfig', () => {
  it('traduce connection_limit a max y quita los parámetros de Prisma 6', () => {
    const { pool, schema } = pgPoolConfig('postgres://u:p@localhost:51214/template1?sslmode=disable&connection_limit=1&pgbouncer=true');
    expect(pool.max).toBe(1);
    expect(pool.connectionTimeoutMillis).toBe(5000);
    expect(pool.connectionString).toBe('postgres://u:p@localhost:51214/template1?sslmode=disable');
    expect(schema).toBeUndefined();
  });

  it('separa el schema y deja el tamaño de pool por defecto si no se indica', () => {
    const { pool, schema } = pgPoolConfig('postgresql://u:p@db.example.ch:5432/nido?schema=app');
    expect(pool.max).toBeUndefined();
    expect(pool.connectionString).toBe('postgresql://u:p@db.example.ch:5432/nido');
    expect(schema).toBe('app');
  });

  it('fija la sesión en UTC: el adaptador de Prisma envía las fechas sin zona', () => {
    expect(pgPoolConfig('postgresql://u:p@db.example.ch/nido').pool.options).toBe('-c TimeZone=UTC');
  });
});
