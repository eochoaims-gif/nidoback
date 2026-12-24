import { addDays, rangeStart, swissDay } from '../../src/common/utils/date-range';
import { AnalyticsService } from '../../src/modules/analytics/analytics.service';
import { bearer, client, register, type Session } from './support/api';
import { adminSession, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const HOUR = 3_600_000;
const today = swissDay(new Date());
const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
/** Mediodía en Suiza de hace `days` días. */
const daysAgo = (days: number) => new Date(rangeStart(addDays(today, -days)).getTime() + 12 * HOUR);

describe('Analítica de administración (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let auth: Record<string, string>;

  beforeAll(async () => { t = await createTestApp(); });
  afterAll(() => t.close());
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.throttler.reset();
    admin = await adminSession(t, await createAdmin(t.prisma));
    auth = bearer(admin.accessToken);
  });

  const overview = async (query = '') => (await expectStatus(client(t).get(`/admin/analytics${query}`).set(auth), 200)).body;
  const ranking = async (query = '') => (await expectStatus(client(t).get(`/admin/analytics/properties${query}`).set(auth), 200)).body;
  const titles = async (query: string) => (await ranking(query)).items.map((item: { title: string }) => item.title);
  const zeros = { newUsers: 0, verifiedAdvertisers: 0, submitted: 0, approved: 0, reports: 0 };

  it('sin datos responde con ceros y sin inventar comparaciones', async () => {
    const body = await overview();
    expect(body).toMatchObject({
      period: { days: 30, to: today },
      audience: { measuredSince: null, totals: { views: 0, contacts: 0, contactRate: null }, previous: null, byOperation: [], byPropertyType: [] },
      // El administrador no cuenta como usuario nuevo.
      activity: { totals: zeros, previous: { newUsers: null, verifiedAdvertisers: null, submitted: null, approved: null, reports: null } },
      review: {
        decided: 0, decisions: { approved: 0, rejected: 0, changesRequested: 0 }, medianHours: null,
        pending: 0, pendingAge: { under1d: 0, d1to3: 0, d3to7: 0, over7d: 0, unknown: 0 }, oldestPendingAt: null,
      },
      cities: [],
    });
    expect(body.daily).toHaveLength(30);
    expect(body.daily.at(-1)).toEqual({ date: today, views: 0, contacts: 0, whatsapp: 0, phone: 0, email: 0, ...zeros });
    expect(await ranking()).toEqual({ items: [], total: 0, page: 1, pageSize: 12, totalPages: 1 });
  });

  it('solo administración puede verla, y valida los parámetros', async () => {
    const user = await register(t);
    for (const path of ['/admin/analytics', '/admin/analytics/properties']) {
      expect((await client(t).get(path)).status).toBe(401);
      expect((await client(t).get(path).set(bearer(user.accessToken))).status).toBe(403);
      for (const query of ['days=0', 'days=8', 'days=abc', 'days=7&days=30', 'otro=1']) {
        expect((await client(t).get(`${path}?${query}`).set(auth)).status).toBe(400);
      }
    }
    for (const query of ['sort=ownerId', 'order=up', 'page=0', 'page=999999999999', 'pageSize=101', 'q=%00', `q=${'x'.repeat(81)}`]) {
      expect((await client(t).get(`/admin/analytics/properties?${query}`).set(auth)).status).toBe(400);
    }
  });

  it('cuenta la actividad real de la plataforma', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const { slug } = await publishedListing(t, owner, admin);
    const pending = await listingInReview(t, owner);
    await expectStatus(client(t).post(`/properties/${slug}/reports`).send({ reason: 'fraud' }), 204);

    const body = await overview('?days=7');
    const expected = { newUsers: 1, verifiedAdvertisers: 1, submitted: 2, approved: 1, reports: 1 };
    expect(body.activity.totals).toEqual(expected);
    expect(body.daily.at(-1)).toMatchObject(expected);
    expect(body.review).toMatchObject({ decided: 1, medianHours: 0, pending: 1 });
    const sent = await t.prisma.propertyStatusHistory.findFirstOrThrow({ where: { propertyId: pending, action: 'submitted' } });
    expect(body.review.oldestPendingAt).toBe(sent.createdAt.toISOString());
  });

  it('suma visitas y contactos de todos los anunciantes y compara periodos completos', async () => {
    const [one, two] = [await verifiedAdvertiser(t, admin, 'business'), await verifiedAdvertiser(t, admin, 'business')];
    const [a, b] = [await publishedListing(t, one, admin), await publishedListing(t, two, admin)];
    await t.prisma.propertyDailyStat.createMany({
      data: [
        { propertyId: a.id, day: dateOf(today), views: 10, contacts: 1, whatsapp: 1 },
        { propertyId: b.id, day: dateOf(addDays(today, -6)), views: 10, contacts: 3, phone: 3 },
        { propertyId: b.id, day: dateOf(addDays(today, -7)), views: 5, contacts: 1, email: 1 },
        { propertyId: a.id, day: dateOf(addDays(today, -13)), views: 3 },
      ],
    });
    const week = await overview('?days=7');
    expect(week.audience).toEqual({
      measuredSince: addDays(today, -13),
      totals: { views: 20, contacts: 4, whatsapp: 1, phone: 3, email: 0, contactRate: 0.2 },
      previous: { views: 8, contacts: 1, whatsapp: 0, phone: 0, email: 1, contactRate: 0.125 },
      byOperation: [{ operation: 'sale', views: 20, contacts: 4 }],
      byPropertyType: [{ type: 'house', views: 20, contacts: 4 }],
    });
    expect(week.daily[0]).toMatchObject({ date: addDays(today, -6), views: 10, contacts: 3 });
    // A 30 días falta medir parte del periodo anterior.
    expect((await overview('?days=30')).audience).toMatchObject({ totals: { views: 28 }, previous: null });
    expect((await overview('?days=365')).daily).toHaveLength(365);
  });

  it('asigna cada hecho a su día de Suiza y compara cada actividad por separado', async () => {
    const start = rangeStart(addDays(today, -6));
    const user = (email: string, createdAt: Date) => ({ email: `${email}@e2e.nido.test`, name: email, passwordHash: 'x', createdAt });
    await t.prisma.user.createMany({
      data: [
        user('primer-instante', start),
        user('justo-antes', new Date(start.getTime() - 1)),
        user('hace-13', daysAgo(13)),
        user('fuera', daysAgo(14)),
      ],
    });
    const body = await overview('?days=7');
    expect(body.activity.totals.newUsers).toBe(1);
    expect(body.daily[0]).toMatchObject({ date: addDays(today, -6), newUsers: 1 });
    expect(body.activity.previous).toEqual({ newUsers: 2, verifiedAdvertisers: null, submitted: null, approved: null, reports: null });
  });

  it('respeta la medianoche suiza en verano y en invierno', async () => {
    const service = t.app.get(AnalyticsService);
    await t.prisma.user.createMany({
      data: ['2026-03-28T22:59:59.999Z', '2026-03-28T23:00:00.000Z', '2026-03-29T21:59:59.999Z', '2026-03-29T22:00:00.000Z']
        .map((createdAt, index) => ({ email: `hora-${index}@e2e.nido.test`, name: 'Hora', passwordHash: 'x', createdAt: new Date(createdAt) })),
    });
    // El 29 de marzo dura 23 horas.
    const { daily } = await service.overview(7, new Date('2026-03-30T10:00:00Z'));
    expect(daily.slice(-3).map(({ date, newUsers }) => [date, newUsers])).toEqual([['2026-03-28', 1], ['2026-03-29', 2], ['2026-03-30', 1]]);
  });

  it('mide el tiempo de revisión desde el último envío, sin contar retiradas', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const id = await listingInReview(t, owner);
    await t.prisma.propertyStatusHistory.deleteMany();
    const entry = (action: string, hoursAgo: number) => ({ propertyId: id, action, toStatus: 'in_review' as const, createdAt: new Date(daysAgo(1).getTime() - hoursAgo * HOUR) });
    await t.prisma.propertyStatusHistory.createMany({
      data: [
        entry('submitted', 100), entry('rejected', 90), // 10 h
        entry('submitted', 50), entry('withdrawn', 45),
        entry('submitted', 30), entry('changes_requested', 28), // 2 h
        entry('submitted', 20), entry('approved', 16.5), // 3,5 h
        entry('submitted', 10),
      ],
    });
    expect((await overview('?days=7')).review).toEqual({
      decided: 3, decisions: { approved: 1, rejected: 1, changesRequested: 1 }, medianHours: 3.5,
      pending: 1, pendingAge: expect.any(Object), oldestPendingAt: new Date(daysAgo(1).getTime() - 10 * HOUR).toISOString(),
    });
    // Una decisión sin envío registrado (anuncio anterior al historial) cuenta, pero no altera la mediana.
    await t.prisma.propertyStatusHistory.deleteMany({ where: { action: 'submitted' } });
    expect((await overview('?days=7')).review).toEqual({
      decided: 3, decisions: { approved: 1, rejected: 1, changesRequested: 1 }, medianHours: null,
      pending: 1, pendingAge: { under1d: 0, d1to3: 0, d3to7: 0, over7d: 0, unknown: 1 }, oldestPendingAt: null,
    });
  });

  it('reparte las decisiones por tipo, solo las del periodo', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const propertyId = await listingInReview(t, owner);
    await t.prisma.propertyStatusHistory.deleteMany();
    const start = rangeStart(addDays(today, -6));
    const entry = (action: string, createdAt: Date) => ({ propertyId, action, toStatus: 'in_review' as const, createdAt });
    await t.prisma.propertyStatusHistory.createMany({
      data: [
        entry('approved', start), entry('approved', daysAgo(1)), entry('rejected', daysAgo(2)), entry('changes_requested', daysAgo(3)),
        entry('changes_requested', daysAgo(4)), entry('changes_requested', daysAgo(5)),
        // No son decisiones, o son del periodo anterior.
        entry('withdrawn', daysAgo(1)), entry('suspended', daysAgo(1)), entry('rejected', new Date(start.getTime() - 1)),
      ],
    });
    expect((await overview('?days=7')).review).toMatchObject({ decided: 6, decisions: { approved: 2, rejected: 1, changesRequested: 3 } });
    expect((await overview('?days=30')).review).toMatchObject({ decided: 7, decisions: { approved: 2, rejected: 2, changesRequested: 3 } });
  });

  it('agrupa la cola por antigüedad del último envío, con los límites exactos', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const base = await listingInReview(t, owner);
    const { ownerId } = await t.prisma.property.findUniqueOrThrow({ where: { id: base } });
    await t.prisma.property.delete({ where: { id: base } });
    const now = new Date('2026-06-15T10:00:00Z');
    const queue = async (name: string, hoursAgo: number[], status: 'in_review' | 'published' = 'in_review') => {
      const { id } = await t.prisma.property.create({ data: { slug: name, title: name, ownerId, status } });
      await t.prisma.propertyStatusHistory.createMany({
        data: hoursAgo.map((hours) => ({ propertyId: id, action: 'submitted', toStatus: 'in_review' as const, createdAt: new Date(now.getTime() - hours * HOUR) })),
      });
    };
    const ms = 1 / HOUR;
    await queue('recien', [0]);
    await queue('casi-1d', [24 - ms]);
    await queue('justo-1d', [24]);
    await queue('casi-3d', [72 - ms]);
    await queue('justo-3d', [72]);
    await queue('casi-7d', [168 - ms]);
    await queue('justo-7d', [168]);
    await queue('muy-antiguo', [5000]);
    // Cuenta el último envío, no el primero.
    await queue('reenviado', [900, 2]);
    await queue('sin-envio', []);
    await queue('publicado', [30], 'published');

    const { review } = await t.app.get(AnalyticsService).overview(7, now);
    expect(review.pendingAge).toEqual({ under1d: 3, d1to3: 2, d3to7: 2, over7d: 2, unknown: 1 });
    expect(review.pending).toBe(10);
  });

  it('reparte la audiencia por operación y por tipo, y suma lo mismo que el total', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) ids.push((await publishedListing(t, owner, admin)).id);
    const [sale, rent, both, untyped, unseen] = ids;
    const set = (id: string, data: object) => t.prisma.property.update({ where: { id }, data });
    await set(sale, { operation: 'venta', propertyType: 'casa' });
    await set(rent, { operation: 'arriendo', propertyType: 'apartamento' });
    // Un anuncio vendido sigue contando lo que se midió.
    await set(both, { operation: 'ambas', propertyType: 'casa', status: 'sold' });
    await set(untyped, { operation: 'arriendo', propertyType: null });
    await set(unseen, { operation: 'venta', propertyType: 'loft' });
    await t.prisma.propertyDailyStat.createMany({
      data: [
        { propertyId: sale, day: dateOf(today), views: 5, contacts: 1 },
        { propertyId: sale, day: dateOf(addDays(today, -6)), views: 2 },
        { propertyId: rent, day: dateOf(today), views: 9, contacts: 2 },
        { propertyId: both, day: dateOf(today), views: 4, contacts: 3 },
        { propertyId: untyped, day: dateOf(today), views: 1 },
        // Periodo anterior y fila sin actividad: no aparecen.
        { propertyId: unseen, day: dateOf(addDays(today, -7)), views: 100, contacts: 10 },
        { propertyId: unseen, day: dateOf(today), views: 0 },
      ],
    });
    const { audience } = await overview('?days=7');
    expect(audience.byOperation).toEqual([
      { operation: 'rent', views: 10, contacts: 2 }, { operation: 'sale', views: 7, contacts: 1 }, { operation: 'both', views: 4, contacts: 3 },
    ]);
    expect(audience.byPropertyType).toEqual([
      { type: 'house', views: 11, contacts: 4 }, { type: 'apartment', views: 9, contacts: 2 }, { type: null, views: 1, contacts: 0 },
    ]);
    expect(audience.totals).toMatchObject({ views: 21, contacts: 6 });
  });

  it('ordena, busca y pagina los anuncios, y agrupa las ciudades', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const other = await verifiedAdvertiser(t, admin, 'business');
    const at = (city: string) => ({ street: 'Rue 1', postalCode: '1200', city, neighborhood: 'Centro', location: { latitude: 46.2, longitude: 6.1 } });
    const a = await publishedListing(t, owner, admin, { title: 'Alfa 100% luminoso' });
    const b = await publishedListing(t, owner, admin, { title: 'beta con terraza', address: at('Ginebra') });
    const c = await publishedListing(t, other, admin, { title: 'Casa sin visitas', address: at('Ginebra') });
    await listingInReview(t, owner, { title: 'Nunca publicado' });
    await t.prisma.propertyDailyStat.createMany({
      data: [
        { propertyId: a.id, day: dateOf(today), views: 10, contacts: 1, whatsapp: 1 },
        { propertyId: b.id, day: dateOf(today), views: 4, contacts: 2, phone: 2 },
        { propertyId: c.id, day: dateOf(addDays(today, -7)), views: 50 },
      ],
    });
    await t.prisma.favorite.create({ data: { userId: other.userId, propertyId: b.id } });

    const page = await ranking('?days=7');
    expect(page).toMatchObject({ total: 3, items: [{ id: a.id, slug: a.slug, status: 'published', city: 'Zúrich', favorites: 0, owner: { id: owner.userId, name: 'Jonas Keller' } }, { id: b.id, favorites: 1 }, { id: c.id }] });
    expect(page.items[0].totals).toEqual({ views: 10, contacts: 1, whatsapp: 1, phone: 0, email: 0, contactRate: 0.1 });
    expect(page.items[2].totals.contactRate).toBeNull();
    expect(JSON.stringify(page)).not.toContain('@');

    const [A, B, C] = ['Alfa 100% luminoso', 'beta con terraza', 'Casa sin visitas'];
    expect(await titles('?days=7&sort=contacts')).toEqual([B, A, C]);
    expect(await titles('?days=7&sort=favorites')).toEqual([B, A, C]);
    // Sin visitas no hay tasa: siempre al final.
    expect(await titles('?days=7&sort=contactRate')).toEqual([B, A, C]);
    expect(await titles('?days=7&sort=contactRate&order=asc')).toEqual([A, B, C]);
    // Sin distinguir mayúsculas.
    expect(await titles('?sort=title&order=asc')).toEqual([A, B, C]);
    expect(await titles('?days=30')).toEqual([C, A, B]);
    expect(await titles('?q=GINEBRA&days=7')).toEqual([B, C]);
    // % y _ se buscan como texto, no como comodines.
    expect(await titles(`?q=${encodeURIComponent('100%')}`)).toEqual([A]);
    expect(await titles('?q=_')).toEqual([]);
    expect(await titles(`?q=${encodeURIComponent("' OR 1=1 --")}`)).toEqual([]);
    expect(await ranking('?days=7&pageSize=2&page=2')).toMatchObject({ total: 3, totalPages: 2, items: [{ id: c.id }] });
    expect(await ranking('?page=1000000')).toMatchObject({ total: 3, items: [] });

    await t.prisma.property.update({ where: { id: c.id }, data: { status: 'sold' } });
    expect((await overview('?days=7')).cities).toEqual([
      { city: 'Zúrich', listings: 1, views: 10, contacts: 1, contactRate: 0.1 },
      { city: 'Ginebra', listings: 1, views: 4, contacts: 2, contactRate: 0.5 },
    ]);
  });
});
