import { addDays, swissDay } from '../../src/common/utils/date-range';
import { PerformanceRecorder } from '../../src/modules/performance/performance-recorder.service';
import { bearer, client, errorReason, register, type Session } from './support/api';
import { adminSession, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari/605.1';
const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);

describe('Rendimiento de los anuncios (e2e)', () => {
  let t: TestApp;
  let admin: Session;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    t.throttler.reset();
    await t.prisma.propertyDailyStat.deleteMany();
  });

  const send = (slug: string, type: string, agent = BROWSER, token?: string) => {
    const request = client(t).post(`/properties/${slug}/events`).set('User-Agent', agent).send({ type });
    return token ? request.set(bearer(token)) : request;
  };

  it('cuenta una vez por visitante y día, con los contactos por canal', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const { id, slug } = await publishedListing(t, owner, admin);
    // En paralelo y repetidas: solo suma una.
    await Promise.all(Array.from({ length: 5 }, () => expectStatus(send(slug, 'view'), 204)));
    await expectStatus(send(slug, 'whatsapp'), 204);
    await expectStatus(send(slug, 'phone'), 204);
    await expectStatus(send(slug, 'phone'), 204);
    // Un contacto sin visita previa cuenta también la visita.
    await expectStatus(send(slug, 'email', PHONE), 204);

    const { body } = await expectStatus(client(t).get(`/advertiser/performance/properties/${id}?days=7`).set(bearer(owner.accessToken)), 200);
    expect(body.totals).toEqual({ views: 2, contacts: 2, whatsapp: 1, phone: 1, email: 1, contactRate: 1 });
    expect(body.daily).toHaveLength(7);
    expect(body.daily.at(-1)).toEqual({ date: swissDay(new Date()), views: 2, contacts: 2, whatsapp: 1, phone: 1, email: 1 });
    expect(body).toMatchObject({ property: { id, slug, status: 'published' }, previous: null, favorites: 0, measuredSince: swissDay(new Date()) });
    expect(body.property.thumbnailUrl).toMatch(/\.webp$/);
  });

  it('no cuenta al dueño, a administradores ni a bots; una sesión caducada cuenta como anónima', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const { id, slug } = await publishedListing(t, owner, admin);
    await expectStatus(send(slug, 'view', BROWSER, owner.accessToken), 204);
    await expectStatus(send(slug, 'view', BROWSER, admin.accessToken), 204);
    await expectStatus(send(slug, 'view', 'Googlebot/2.1'), 204);
    expect(await t.prisma.propertyDailyStat.count({ where: { propertyId: id } })).toBe(0);
    await expectStatus(send(slug, 'view', BROWSER, 'no.es.valido'), 204);
    const visitor = await register(t);
    await expectStatus(send(slug, 'view', PHONE, visitor.accessToken), 204);
    expect(await t.prisma.propertyDailyStat.findFirst({ where: { propertyId: id } })).toMatchObject({ views: 2, contacts: 0 });
  });

  it('valida el evento, el origen y que el anuncio esté publicado', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const pending = await listingInReview(t, owner);
    const { slug } = await publishedListing(t, owner, admin);
    expect((await send(slug, 'share')).status).toBe(400);
    expect((await send(pending, 'view')).status).toBe(404);
    expect((await send('no-existe', 'view')).status).toBe(404);
    expect((await client(t).raw.post(`/api/v1/properties/${slug}/events`).set('Origin', 'https://otro.example').send({ type: 'view' })).status).toBe(403);
  });

  it('no guarda datos del visitante y borra las huellas al cambiar de día', async () => {
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const { id, slug } = await publishedListing(t, owner, admin);
    const recorder = t.app.get(PerformanceRecorder);
    const visitor = { ip: '203.0.113.7', userAgent: BROWSER };
    const now = new Date();
    await recorder.record(slug, 'view', visitor, undefined, now);
    const stored = JSON.stringify([await t.prisma.propertyStatVisit.findMany(), await t.prisma.propertyDailyStat.findMany()]);
    expect(stored).not.toContain('203.0.113.7');
    expect(stored).not.toContain('Mozilla');

    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    await recorder.record(slug, 'view', visitor, undefined, tomorrow);
    expect(await t.prisma.propertyStatSalt.count()).toBe(1);
    expect(await t.prisma.propertyStatVisit.count()).toBe(1);
    // El mismo visitante vuelve a contar al día siguiente.
    expect(await t.prisma.propertyDailyStat.count({ where: { propertyId: id, views: 1 } })).toBe(2);
    await t.prisma.propertyStatSalt.deleteMany();
  });

  it('resume, compara, ordena y pagina solo los anuncios propios publicados', async () => {
    const api = client(t);
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const auth = bearer(owner.accessToken);
    const [a, b, c] = [
      await publishedListing(t, owner, admin, { title: 'Anuncio A' }),
      await publishedListing(t, owner, admin, { title: 'Anuncio B' }),
      await publishedListing(t, owner, admin, { title: 'Anuncio C' }),
    ];
    const draft = await listingInReview(t, owner, { title: 'Sin publicar' });
    const other = await verifiedAdvertiser(t, admin, 'business');
    const foreign = await publishedListing(t, other, admin);

    const today = swissDay(new Date());
    await t.prisma.propertyDailyStat.createMany({
      data: [
        { propertyId: a.id, day: dateOf(today), views: 10, contacts: 1, whatsapp: 1 },
        { propertyId: a.id, day: dateOf(addDays(today, -7)), views: 4 },
        { propertyId: b.id, day: dateOf(addDays(today, -6)), views: 5, contacts: 2, phone: 2 },
        { propertyId: a.id, day: dateOf(addDays(today, -13)), views: 1 },
        { propertyId: foreign.id, day: dateOf(today), views: 99 },
      ],
    });
    await t.prisma.favorite.create({ data: { userId: other.userId, propertyId: b.id } });

    const overview = (await expectStatus(api.get('/advertiser/performance?days=7').set(auth), 200)).body;
    expect(overview.totals).toEqual({ views: 15, contacts: 3, whatsapp: 1, phone: 2, email: 0, contactRate: 0.2 });
    expect(overview.previous).toMatchObject({ views: 5, contacts: 0, contactRate: 0 });
    expect(overview.favorites).toBe(1);
    expect(overview.daily[0]).toEqual({ date: addDays(today, -6), views: 5, contacts: 2 });
    // Con 30 días no hay medición completa del periodo anterior.
    expect((await expectStatus(api.get('/advertiser/performance').set(auth), 200)).body).toMatchObject({ period: { days: 30 }, previous: null });

    const list = async (query: string) => (await expectStatus(api.get(`/advertiser/performance/properties?days=7&${query}`).set(auth), 200)).body;
    const titles = async (query: string) => (await list(query)).items.map((item: { title: string }) => item.title);
    expect(await titles('')).toEqual(['Anuncio A', 'Anuncio B', 'Anuncio C']);
    expect(await titles('sort=contactRate')).toEqual(['Anuncio B', 'Anuncio A', 'Anuncio C']);
    expect(await titles('sort=contactRate&order=asc')).toEqual(['Anuncio A', 'Anuncio B', 'Anuncio C']);
    expect(await titles('sort=favorites')).toEqual(['Anuncio B', 'Anuncio A', 'Anuncio C']);
    expect(await titles('sort=title&q=anuncio%20c')).toEqual(['Anuncio C']);
    expect(await titles('status=paused')).toEqual([]);
    const second = await list('page=2&pageSize=2');
    expect(second).toMatchObject({ total: 3, page: 2, totalPages: 2, items: [{ id: c.id, totals: { views: 0, contactRate: null }, previous: { views: 0 } }] });

    // Permisos: ajeno o nunca publicado → 404; sin sesión → 401; otro rol → 403; periodo no admitido → 400.
    expect((await api.get(`/advertiser/performance/properties/${foreign.id}`).set(auth)).status).toBe(404);
    expect((await api.get(`/advertiser/performance/properties/${draft}`).set(auth)).status).toBe(404);
    expect((await api.get('/advertiser/performance')).status).toBe(401);
    expect((await api.get('/advertiser/performance').set(bearer((await register(t)).accessToken))).status).toBe(403);
    expect((await api.get('/advertiser/performance?days=12').set(auth)).status).toBe(400);
  });

  it('la API limita las estadísticas según el plan', async () => {
    const api = client(t);
    const adminAuth = bearer(admin.accessToken);
    const owner = await verifiedAdvertiser(t, admin, 'business');
    const auth = bearer(owner.accessToken);
    const { id } = await publishedListing(t, owner, admin);
    const today = swissDay(new Date());
    await t.prisma.propertyDailyStat.createMany({
      data: [
        { propertyId: id, day: dateOf(today), views: 10, contacts: 2, whatsapp: 2 },
        { propertyId: id, day: dateOf(addDays(today, -13)), views: 4 },
      ],
    });
    const get = (path: string) => api.get(`/advertiser/performance${path}`).set(auth);
    const usePlan = (planId: string) => expectStatus(api.put(`/admin/advertisers/${owner.userId}/plan`).set(adminAuth).send({ planId }), 200);
    const denied = async (path: string) => {
      const res = await get(path);
      expect([path, res.status, errorReason(res)]).toEqual([path, 403, 'plan_feature_unavailable']);
    };
    const hidden = { whatsapp: null, phone: null, email: null };

    await usePlan('private');
    expect((await expectStatus(get('?days=7'), 200)).body).toMatchObject({
      access: { plan: 'private', allowedDays: [7, 30] }, totals: { views: 10, contacts: 2, ...hidden, contactRate: null }, previous: null, daily: null,
    });
    const table = (await expectStatus(get('/properties?days=7'), 200)).body;
    expect(table).toMatchObject({ access: { plan: 'private' }, total: 1, items: [{ id, totals: { views: 10, ...hidden, contactRate: null }, previous: null }] });
    for (const path of ['?days=90', '?days=365', '/properties?days=90', '/properties?sort=contactRate', `/properties/${id}`]) await denied(path);

    await usePlan('starter');
    const starter = (await expectStatus(get('?days=7'), 200)).body;
    expect(starter).toMatchObject({ totals: { ...hidden, contactRate: 0.2 }, previous: { views: 4, ...hidden } });
    expect(starter.daily).toHaveLength(7);
    await expectStatus(get('?days=90'), 200);
    await expectStatus(get('/properties?sort=contactRate'), 200);
    for (const path of ['?days=365', `/properties/${id}`]) await denied(path);

    // Con el plan archivado vuelve a lo básico; al reactivarlo recupera también los datos anteriores.
    await usePlan('business');
    await expectStatus(api.patch('/admin/plans/business').set(adminAuth).send({ active: false }), 200);
    expect((await expectStatus(get('?days=7'), 200)).body).toMatchObject({ access: { plan: null }, daily: null });
    await expectStatus(api.patch('/admin/plans/business').set(adminAuth).send({ active: true }), 200);
    expect((await expectStatus(get(`/properties/${id}?days=365`), 200)).body.totals).toMatchObject({ views: 14, whatsapp: 2 });
  });
});
