import type { PoolConfig } from 'pg';

/** Equivalente al tiempo de espera de conexión de Prisma 6 (con `pg` el valor por defecto es infinito). */
const CONNECTION_TIMEOUT_MS = 5_000;

/**
 * El adaptador de Prisma envía y lee las fechas en UTC sin indicar la zona: con columnas `timestamptz`,
 * una conexión en otra zona horaria guardaría horas equivocadas.
 * El pooler de Supabase ignora esta opción: allí cuenta la zona de la base, que es UTC y no debe cambiarse.
 */
const UTC_SESSION = '-c TimeZone=UTC';

/** Parámetros de URL que solo entendía el motor de Prisma 6; con `pg` se traducen o se descartan. */
const PRISMA6_PARAMS = ['connection_limit', 'pgbouncer', 'pool_timeout', 'statement_cache_size', 'schema'];

/**
 * Convierte `DATABASE_URL` en la configuración del pool de `pg` que usa el adaptador de Prisma 7.
 * - `connection_limit` → `max` (p. ej. `prisma dev`/PGlite solo admite una conexión).
 * - `schema` → se devuelve aparte para el adaptador.
 * - El resto de parámetros (sslmode, application_name…) los interpreta `pg`.
 */
export function pgPoolConfig(databaseUrl: string): { pool: PoolConfig; schema?: string } {
  const url = new URL(databaseUrl);
  const limit = Number(url.searchParams.get('connection_limit'));
  const schema = url.searchParams.get('schema') ?? undefined;
  for (const param of PRISMA6_PARAMS) url.searchParams.delete(param);
  return {
    pool: {
      connectionString: url.toString(),
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
      options: UTC_SESSION,
      ...(Number.isInteger(limit) && limit > 0 ? { max: limit } : {}),
    },
    ...(schema ? { schema } : {}),
  };
}
