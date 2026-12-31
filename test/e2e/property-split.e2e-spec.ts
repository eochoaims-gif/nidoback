import { bearer, client, errorCode, type Session } from './support/api';
import { adminSession, completeListing, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

/** El anuncio repartido en `Property`, `PropertyDetail`, `PropertyContact` y `PropertyModerationLog`. */
describe('Anuncio repartido en varias tablas (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let owner: Session;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    owner = await verifiedAdvertiser(t, admin, 'starter');
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  const mine = (id: string) => `/advertiser/properties/${id}`;
  const create = async (body: object) => (await expectStatus(client(t).post('/advertiser/properties').set(bearer(owner.accessToken)).send(body), 201)).body;
  const patch = (id: string, body: object) => client(t).patch(mine(id)).set(bearer(owner.accessToken)).send(body);
  const get = async (id: string) => (await expectStatus(client(t).get(mine(id)).set(bearer(owner.accessToken)), 200)).body;
  const review = (id: string, body: object) => client(t).post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send(body);

  it('guarda cada dato en su tabla y la API los devuelve juntos', async () => {
    const body = completeListing({ description: 'Texto «largo» con emoji 🏔 y más de veinte letras', floor: -1, bedrooms: 4 });
    const { id } = await create(body);
    const row = await t.prisma.property.findUniqueOrThrow({ where: { id }, include: { detail: true, contact: true } });
    expect(row.bedrooms).toBe(4);
    expect(row.detail).toMatchObject({ description: body.description, floor: -1 });
    expect(row.contact?.contactEmail).not.toBe('');
    expect(await get(id)).toMatchObject({ description: body.description, floor: -1, bedrooms: 4, contact: { email: row.contact!.contactEmail } });
  });

  it('un borrador vacío guarda null y la API sigue devolviendo números', async () => {
    const created = await create({});
    expect(created).toMatchObject({ bedrooms: 0, bathrooms: 0, halfBathrooms: 0, livingRooms: 1, kitchens: 1, parking: 0, description: '' });
    expect(await t.prisma.property.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({ bedrooms: null, bathrooms: null, parking: null });
    const saved = await expectStatus(patch(created.id, { bedrooms: 2, kitchens: null }), 200);
    expect(saved.body).toMatchObject({ bedrooms: 2, kitchens: 1 });
    await expectStatus(patch(created.id, { bedrooms: -1 }), 400);
  });

  it('un anuncio sin filas de detalle ni contacto se lee vacío y se puede completar', async () => {
    const { id } = await t.prisma.property.create({ data: { slug: 'solo-base', title: 'Solo base', ownerId: owner.userId } });
    expect(await get(id)).toMatchObject({ description: '', contact: { name: '' } });
    expect((await expectStatus(patch(id, { description: 'Nuevo', contact: { name: 'Ana' } }), 200)).body).toMatchObject({ description: 'Nuevo', contact: { name: 'Ana' } });
  });

  it('cambiar solo el texto o el contacto también detecta ediciones simultáneas', async () => {
    for (const change of [{ description: 'Una descripción distinta y suficientemente larga.' }, { contact: { name: 'Otra persona' } }]) {
      const { id } = await publishedListing(t, owner, admin);
      const seen = await get(id);
      await expectStatus(patch(id, change), 200);
      const stale = await client(t).post(`/admin/properties/${id}/status`).set(bearer(admin.accessToken))
        .send({ action: 'pause', note: 'Motivo', expectedUpdatedAt: seen.updatedAt });
      expect(stale.status).toBe(409);
      expect(errorCode(stale)).toBe('stale_property');
    }
  });

  it('reenviar el formulario de un anuncio publicado con datos sin indicar no exige revisión', async () => {
    const { id } = await publishedListing(t, owner, admin);
    await t.prisma.property.update({ where: { id }, data: { bedrooms: null, parking: null } });
    const { bedrooms, parking } = await get(id);
    await expectStatus(patch(id, { bedrooms, parking, heating: 'Bomba de calor' }), 200);
    const blocked = await patch(id, { bedrooms: 5, description: 'No debe guardarse aunque sea inmediato.' });
    expect(blocked.status).toBe(409);
    expect((await get(id)).description).not.toMatch(/No debe guardarse/);
  });

  it('duplicar copia detalle y contacto, pero no la moderación', async () => {
    const id = await listingInReview(t, owner);
    await expectStatus(review(id, { decision: 'reject', note: 'Faltan fotos' }), 200);
    const source = await get(id);
    const copy = (await expectStatus(client(t).post(`${mine(id)}/duplicate`).set(bearer(owner.accessToken)), 201)).body;
    expect(copy).toMatchObject({ status: 'draft', rejectionReason: null, description: source.description, contact: source.contact, amenities: source.amenities });
    expect(await t.prisma.propertyModerationLog.count({ where: { propertyId: copy.id } })).toBe(0);
  });

  it('conserva todas las revisiones y muestra solo la observación vigente', async () => {
    const id = await listingInReview(t, owner);
    await expectStatus(review(id, { decision: 'reject', note: 'Faltan fotos' }), 200);
    expect((await get(id)).rejectionReason).toBe('Faltan fotos');
    // Un rechazado no se reenvía sin cambios.
    await expectStatus(client(t).patch(mine(id)).set(bearer(owner.accessToken)).send({ title: 'Casa con más fotos' }), 200);
    for (const status of ['draft', 'in_review']) {
      await expectStatus(client(t).post(`${mine(id)}/status`).set(bearer(owner.accessToken)).send({ status }), 200);
    }
    const pending = await expectStatus(client(t).get(`/admin/properties/${id}`).set(bearer(admin.accessToken)), 200);
    expect(pending.body.moderationNote).toBeNull();
    await expectStatus(review(id, { decision: 'approve' }), 200);
    const logs = await t.prisma.propertyModerationLog.findMany({ where: { propertyId: id }, orderBy: { createdAt: 'asc' }, select: { status: true, note: true, reviewerId: true } });
    expect(logs).toEqual([
      { status: 'in_review', note: null, reviewerId: null },
      { status: 'rejected', note: 'Faltan fotos', reviewerId: admin.userId },
      { status: 'in_review', note: null, reviewerId: null },
      { status: 'published', note: null, reviewerId: admin.userId },
    ]);
  });

  it('el motivo interno de un bloqueo queda en la auditoría y nunca en lo que ve el anunciante', async () => {
    const other = await verifiedAdvertiser(t, admin, 'starter');
    const { id } = await publishedListing(t, other, admin);
    await expectStatus(client(t).post(`/admin/users/${other.userId}/block`).set(bearer(admin.accessToken)).send({ reason: 'Sospecha interna' }), [200, 201, 204]);
    const latest = await t.prisma.propertyModerationLog.findFirstOrThrow({ where: { propertyId: id }, orderBy: { createdAt: 'desc' } });
    expect(latest).toMatchObject({ status: 'suspended', note: null });
    expect(await t.prisma.propertyStatusHistory.count({ where: { propertyId: id, note: 'Sospecha interna' } })).toBe(1);
  });

  it('valida según el tipo de inmueble guardado, también en ediciones parciales', async () => {
    const { id } = await create({ propertyType: 'house', bedrooms: 3 });
    // Los terrenos aún no se admiten por la API: se simula uno ya guardado.
    await expectStatus(patch(id, { propertyType: 'land' }), 400);
    await t.prisma.property.update({ where: { id }, data: { propertyType: 'terreno' } });
    const rejected = await patch(id, { bedrooms: 3, floor: 2, title: 'Parcela' });
    expect(rejected.status).toBe(422);
    expect(errorCode(rejected)).toBe('field_not_applicable');
    expect(rejected.body.error.details.fields).toEqual(['bedrooms', 'floor']);
    expect((await get(id)).title).not.toBe('Parcela');
    expect((await expectStatus(patch(id, { bedrooms: 0, title: 'Parcela' }), 200)).body).toMatchObject({ title: 'Parcela', bedrooms: 0, kitchens: 0 });
    expect((await t.prisma.property.findUniqueOrThrow({ where: { id } })).bedrooms).toBeNull();
    // Con el tipo nuevo en la misma petición se aplican sus reglas.
    expect((await expectStatus(patch(id, { propertyType: 'house', bedrooms: 3 }), 200)).body.bedrooms).toBe(3);
  });

  it('borrar el anuncio borra sus tablas asociadas', async () => {
    const id = await listingInReview(t, owner);
    await t.prisma.property.delete({ where: { id } });
    const where = { propertyId: id };
    expect(await Promise.all([t.prisma.propertyDetail.count({ where }), t.prisma.propertyContact.count({ where }), t.prisma.propertyModerationLog.count({ where })])).toEqual([0, 0, 0]);
  });

  it('todas las fechas llevan zona y se guarda el instante exacto', async () => {
    const naive = await t.prisma.$queryRaw`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND data_type = 'timestamp without time zone' AND table_name <> '_prisma_migrations'`;
    expect(naive).toEqual([]);
    // Alrededor del cambio de hora en Suiza, con milisegundos: la base debe tener el mismo instante que se envió.
    for (const at of ['2026-03-29T00:59:59.999Z', '2026-10-25T01:30:00.001Z', '2026-07-01T23:30:00.123Z']) {
      const { id } = await t.prisma.property.create({ data: { slug: `fecha-${Date.parse(at)}`, title: 'Fecha', ownerId: owner.userId, publishedAt: new Date(at) } });
      const [stored] = await t.prisma.$queryRaw<{ ms: string }[]>`SELECT (EXTRACT(EPOCH FROM "publishedAt") * 1000)::bigint::text AS "ms" FROM "Property" WHERE "id" = ${id}`;
      expect(Number(stored.ms)).toBe(Date.parse(at));
      expect((await t.prisma.property.findUniqueOrThrow({ where: { id } })).publishedAt?.toISOString()).toBe(at);
    }
  });
});
