import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Client } from 'pg';
import { pgPoolConfig } from '../../src/prisma/pg-pool-config';
import { copyDatabase } from '../../src/scripts/database-copy';
import { BACKEND_ROOT } from './setup/e2e-database';
import { register } from './support/api';
import { adminSession, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase } from './support/test-app';

/**
 * Copia entre dos bases reales (la usada para pasar de Render a Supabase).
 * Necesita una segunda base local, que también se VACÍA: `E2E_COPY_DATABASE_URL`.
 */
const targetUrl = process.env.E2E_COPY_DATABASE_URL;
if (targetUrl && !['localhost', '127.0.0.1'].includes(new URL(targetUrl).hostname)) throw new Error('E2E_COPY_DATABASE_URL debe ser local.');

describe('Acceso público a la base', () => {
  it('todas las tablas tienen seguridad por filas: la API de datos de Supabase no puede leerlas', async () => {
    const db = new Client(pgPoolConfig(process.env.DATABASE_URL!).pool);
    await db.connect();
    const { rows } = await db.query(
      `SELECT relname FROM pg_class WHERE relkind IN ('r', 'p') AND relnamespace = current_schema()::regnamespace AND NOT relrowsecurity`,
    );
    await db.end();
    expect(rows).toEqual([]);
  });
});

(targetUrl ? describe : describe.skip)('Copia de la base de datos', () => {
  let source: Client;
  let target: Client;

  const tables = async (db: Client) =>
    (await db.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`)).rows.map((r) => r.t);
  const clear = async (db: Client) => db.query(`TRUNCATE ${(await tables(db)).map((t) => `"${t}"`).join(', ')} CASCADE`);
  const all = async (db: Client, table: string) => (await db.query(`SELECT to_jsonb(t) AS row FROM "${table}" t ORDER BY 1`)).rows;

  beforeAll(async () => {
    const t = await createTestApp();
    await resetDatabase(t.prisma);
    const admin = await adminSession(t, await createAdmin(t.prisma));
    const advertiser = await verifiedAdvertiser(t, admin);
    const listing = await publishedListing(t, advertiser, admin, { title: `Ático «L'Été» "Zürich" 🏔 \\ salto\ny fin` });
    expect(listing).toBeDefined();
    const { userId } = await register(t);
    // Cuenta de Google con foto: sin contraseña, y con un archivo que apunta dos veces a la misma cuenta.
    await t.prisma.user.update({ where: { id: userId }, data: { passwordHash: null, googleSub: 'google-1' } });
    await t.prisma.storedFile.create({
      data: { ownerId: userId, avatarOfId: userId, storageKey: `avatars/${userId}/a.webp`, visibility: 'public', originalName: 'foto-de-perfil.webp', mimeType: 'image/webp', size: 1 },
    });
    const service = { kind: 'featured_listing' as const, content: { es: { name: 'Destacado', description: 'ñ 🏠' } } };
    await t.prisma.service.create({ data: { ...service, id: 'propio-de-origen', planIds: ['private', 'a,b "c"'] } });
    await t.prisma.$executeRaw`SELECT setval('"Order_number_seq"', 41, true)`;
    await t.close();

    execFileSync(process.execPath, [join(BACKEND_ROOT, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT, env: { ...process.env, DATABASE_URL: targetUrl }, stdio: 'pipe',
    });
    source = new Client(pgPoolConfig(process.env.DATABASE_URL!).pool);
    target = new Client(pgPoolConfig(targetUrl!).pool);
    await source.connect();
    await target.connect();
  }, 60_000);
  afterAll(async () => {
    await source?.end();
    await target?.end();
  });
  beforeEach(() => clear(target));

  it('copia todas las tablas sin perder ni alterar nada, y conserva el contador de pedidos', async () => {
    // El destino trae servicios iniciales de las migraciones: los de origen los sustituyen.
    await target.query(`INSERT INTO "Service" ("id", "kind", "content", "updatedAt") VALUES ('de-la-migracion', 'featured_listing', '{}', now())`);

    const copied = await copyDatabase(source, target);

    expect(copied.map((c) => c.table).sort()).toEqual((await tables(source)).sort());
    expect(copied.find((c) => c.table === 'User')?.rows).toBe(3);
    expect(copied.find((c) => c.table === 'Property')?.rows).toBe(1);
    for (const { table } of copied) expect({ table, rows: await all(target, table) }).toEqual({ table, rows: await all(source, table) });
    const next = await target.query<{ n: string }>(`SELECT nextval('"Order_number_seq"') AS n`);
    expect(Number(next.rows[0].n)).toBe(42);
  });

  it('conserva todos los decimales aunque una base los muestre redondeados (Supabase)', async () => {
    const { rows: [saved] } = await source.query(`SELECT "latitude" FROM "Property"`);
    await source.query(`UPDATE "Property" SET "latitude" = 47.38190474506325`);
    try {
      for (const [origin, destination] of [[1, 0], [0, 1]]) {
        await clear(target);
        await source.query(`SET extra_float_digits = ${origin}`);
        await target.query(`SET extra_float_digits = ${destination}`);
        await copyDatabase(source, target);
        await target.query('SET extra_float_digits = 1');
        expect((await target.query(`SELECT "latitude"::text AS v FROM "Property"`)).rows).toEqual([{ v: '47.38190474506325' }]);
      }
    } finally {
      for (const db of [source, target]) await db.query('RESET extra_float_digits');
      await source.query(`UPDATE "Property" SET "latitude" = $1`, [saved.latitude]);
    }
  });

  it('repetirla se niega y no duplica ni borra lo que ya hay', async () => {
    await copyDatabase(source, target);
    await target.query(`UPDATE "User" SET "name" = 'Cambiado en destino'`);
    await expect(copyDatabase(source, target)).rejects.toThrow(/ya tiene datos/);
    const { rows } = await target.query(`SELECT count(*)::int AS n FROM "User" WHERE "name" = 'Cambiado en destino'`);
    expect(rows[0].n).toBe(3);
  });

  it('si falla a la mitad, el destino queda como estaba', async () => {
    await target.query(`ALTER TABLE "PropertyMedia" RENAME TO "PropertyMediaTemporal"`);
    try {
      await expect(copyDatabase(source, target)).rejects.toThrow(/esquema no coincide.*PropertyMedia/);
    } finally {
      await target.query(`ALTER TABLE "PropertyMediaTemporal" RENAME TO "PropertyMedia"`);
    }
    await target.query(`ALTER TABLE "Property" ADD CONSTRAINT "falla" CHECK ("title" IS NULL) NOT VALID`);
    try {
      await expect(copyDatabase(source, target)).rejects.toThrow(/falla/);
    } finally {
      await target.query(`ALTER TABLE "Property" DROP CONSTRAINT "falla"`);
    }
    expect((await target.query(`SELECT count(*)::int AS n FROM "User"`)).rows[0].n).toBe(0);
  });

  it('no escribe nunca en el origen', async () => {
    const before = await all(source, 'User');
    await copyDatabase(source, target);
    expect(await all(source, 'User')).toEqual(before);
    expect((await source.query(`SELECT nextval('"Order_number_seq"') AS n`)).rows[0].n).toBe('42');
    await source.query(`SELECT setval('"Order_number_seq"', 41, true)`);
  });
});
