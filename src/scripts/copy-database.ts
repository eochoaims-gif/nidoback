/**
 * Copia los datos de una base a otra vacía (p. ej. de Render a Supabase):
 *   SOURCE_DATABASE_URL=… TARGET_DATABASE_URL=… pnpm db:copy
 * El destino necesita las migraciones aplicadas. El origen no se modifica.
 */
import 'dotenv/config';
import { Client } from 'pg';
import { pgPoolConfig } from '../prisma/pg-pool-config';
import { copyDatabase } from './database-copy';

function connect(name: string): { client: Client; label: string } {
  const url = process.env[name];
  if (!url) throw new Error(`Falta ${name}.`);
  const { host, pathname } = new URL(url);
  return { client: new Client(pgPoolConfig(url).pool), label: `${host}${pathname}` };
}

async function main(): Promise<void> {
  const source = connect('SOURCE_DATABASE_URL');
  const target = connect('TARGET_DATABASE_URL');
  if (source.label === target.label) throw new Error('El origen y el destino son la misma base.');
  console.log(`Origen:  ${source.label} (solo lectura)\nDestino: ${target.label}`);
  try {
    await source.client.connect();
    await target.client.connect();
    const copied = await copyDatabase(source.client, target.client);
    for (const { table, rows } of copied) if (rows > 0) console.log(`  ${table}: ${rows}`);
    console.log(`✔ ${copied.length} tablas copiadas y comprobadas.`);
  } finally {
    await Promise.allSettled([source.client.end(), target.client.end()]);
  }
}

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : 'Error desconocido'}`);
  process.exitCode = 1;
});
