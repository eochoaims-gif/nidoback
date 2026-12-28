import type { Client } from 'pg';

const MIGRATIONS = '_prisma_migrations';
/** Tablas que las migraciones ya rellenan con valores iniciales: se sustituyen por los de origen. */
const PREFILLED = new Set(['Service']);
const BATCH = 500;

export interface CopiedTable {
  table: string;
  rows: number;
}

const id = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** Orden de inserción: cada tabla después de las que referencia. */
export function sortByDependencies(tables: string[], references: { from: string; to: string }[]): string[] {
  const pending = new Map(tables.map((t) => [t, new Set(references.filter((r) => r.from === t && r.to !== t).map((r) => r.to))]));
  const sorted: string[] = [];
  while (pending.size > 0) {
    const ready = [...pending].filter(([, needs]) => [...needs].every((n) => !pending.has(n))).map(([t]) => t);
    if (ready.length === 0) throw new Error(`Referencias circulares entre tablas: ${[...pending.keys()].join(', ')}.`);
    for (const table of ready) {
      pending.delete(table);
      sorted.push(table);
    }
  }
  return sorted;
}

async function columns(db: Client): Promise<Map<string, string>> {
  const { rows } = await db.query<{ table: string; columns: string }>(`
    SELECT c.relname AS "table", string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' ORDER BY a.attname) AS "columns"
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind = 'r' AND c.relname <> '${MIGRATIONS}'
    GROUP BY c.relname ORDER BY c.relname`);
  return new Map(rows.map((r) => [r.table, r.columns]));
}

async function count(db: Client, table: string): Promise<number> {
  return (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${id(table)}`)).rows[0].n;
}

/** Huella del contenido completo, independiente del orden físico de filas y columnas. */
async function fingerprint(db: Client, table: string): Promise<string> {
  const { rows } = await db.query<{ hash: string }>(
    `SELECT md5(coalesce(string_agg(h, '' ORDER BY h), '')) AS hash FROM (SELECT md5(to_jsonb(t)::text) AS h FROM ${id(table)} t) x`,
  );
  return rows[0].hash;
}

/**
 * Copia todos los datos entre dos bases con el mismo esquema, en una sola transacción: si algo falla
 * o el contenido no coincide, el destino queda como estaba. El origen se abre en solo lectura.
 * Se niega si el destino ya tiene datos.
 */
export async function copyDatabase(source: Client, target: Client): Promise<CopiedTable[]> {
  // Mismo formato de texto en las dos: fechas en UTC y decimales completos (Supabase los redondea a 15 cifras).
  for (const db of [source, target]) await db.query(`SET TIME ZONE 'UTC'; SET extra_float_digits = 1`);
  await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await target.query('BEGIN');
  try {
    const [from, to] = [await columns(source), await columns(target)];
    if (from.size === 0) throw new Error('La base de origen no tiene tablas.');
    const different = [...new Set([...from.keys(), ...to.keys()])].filter((t) => from.get(t) !== to.get(t));
    if (different.length > 0) throw new Error(`El esquema no coincide en: ${different.join(', ')}. Aplique las migraciones en ambas bases.`);

    for (const table of to.keys()) {
      if (!PREFILLED.has(table) && (await count(target, table)) > 0) throw new Error(`El destino ya tiene datos en ${table}. No se ha copiado nada.`);
    }
    for (const table of PREFILLED) if (to.has(table)) await target.query(`DELETE FROM ${id(table)}`);

    const references = await target.query<{ from: string; to: string }>(`
      SELECT a.relname AS "from", b.relname AS "to" FROM pg_constraint k
      JOIN pg_class a ON a.oid = k.conrelid JOIN pg_class b ON b.oid = k.confrelid
      WHERE k.contype = 'f' AND a.relnamespace = current_schema()::regnamespace`);

    const copied: CopiedTable[] = [];
    for (const table of sortByDependencies([...from.keys()], references.rows)) {
      // PostgreSQL convierte los valores a JSON y de vuelta: JavaScript solo transporta el texto, sin redondeos.
      const { rows } = await source.query<{ row: string }>(`SELECT to_json(t)::text AS row FROM ${id(table)} t`);
      if (selfReferences(references.rows, table) && rows.length > BATCH) throw new Error(`${table} se referencia a sí misma y no cabe en un lote.`);
      for (let i = 0; i < rows.length; i += BATCH) {
        const batch = `[${rows.slice(i, i + BATCH).map((r) => r.row).join(',')}]`;
        await target.query(`INSERT INTO ${id(table)} SELECT * FROM json_populate_recordset(NULL::${id(table)}, $1::json)`, [batch]);
      }
      if ((await fingerprint(source, table)) !== (await fingerprint(target, table))) throw new Error(`El contenido de ${table} no coincide tras copiarlo.`);
      copied.push({ table, rows: rows.length });
    }
    await copySequences(source, target);
    await target.query('COMMIT');
    return copied;
  } catch (error) {
    await target.query('ROLLBACK');
    throw error;
  } finally {
    await source.query('ROLLBACK');
  }
}

const selfReferences = (references: { from: string; to: string }[], table: string): boolean =>
  references.some((r) => r.from === table && r.to === table);

/** Los contadores (p. ej. el número de pedido) siguen donde iban y no repiten valores. */
async function copySequences(source: Client, target: Client): Promise<void> {
  const { rows } = await source.query<{ name: string }>(
    `SELECT relname AS name FROM pg_class WHERE relkind = 'S' AND relnamespace = current_schema()::regnamespace`,
  );
  for (const { name } of rows) {
    const state = (await source.query<{ last_value: string; is_called: boolean }>(`SELECT last_value, is_called FROM ${id(name)}`)).rows[0];
    await target.query('SELECT setval($1::regclass, $2::bigint, $3)', [id(name), state.last_value, state.is_called]);
  }
}
