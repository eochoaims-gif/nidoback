import { OutboxRelay } from '../../src/modules/outbox/outbox.relay';
import { MAX_REPORTS_PER_CASE, ReportsService } from '../../src/modules/reports/reports.service';
import { bearer, client, errorCode, errorReason, register, type Session } from './support/api';
import { adminSession, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

describe('Denuncias de anuncios (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let owner: Session;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    owner = await verifiedAdvertiser(t, admin, 'business');
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    t.throttler.reset();
    await t.prisma.propertyReportCase.deleteMany();
    await t.prisma.notification.deleteMany();
  });

  const report = (slug: string, body: object, token?: string) => {
    const request = client(t).post(`/properties/${slug}/reports`).send(body);
    return token ? request.set(bearer(token)) : request;
  };
  const adminGet = async (path = '') => (await expectStatus(client(t).get(`/admin/property-reports${path}`).set(bearer(admin.accessToken)), 200)).body;
  const resolve = (id: string, body: object) => client(t).post(`/admin/property-reports/${id}/resolve`).set(bearer(admin.accessToken)).send(body);
  const drain = async () => {
    const relay = t.app.get(OutboxRelay);
    for (let i = 0; i < 100; i += 1) {
      relay.kick();
      if (!(await t.prisma.outboxEvent.count({ where: { processedAt: null, failedAt: null } }))) return;
      await new Promise((done) => setTimeout(done, 20));
    }
    throw new Error('Quedan eventos sin entregar.');
  };
  const noticesOf = async (userId: string) => {
    await drain();
    return t.prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  };

  it('agrupa las denuncias en un caso, con un solo aviso a administración', async () => {
    const { id, slug } = await publishedListing(t, owner, admin, { title: 'Ático sospechoso' });
    const reporter = await register(t);
    await expectStatus(report(slug, { reason: 'fraud', details: 'Pide el depósito antes de la visita.' }, reporter.accessToken), 204);
    // Repetida con la misma cuenta: misma respuesta, sin duplicar.
    await expectStatus(report(slug, { reason: 'duplicate' }, reporter.accessToken), 204);
    // A la vez y sin sesión.
    await Promise.all([1, 2].map(() => expectStatus(report(slug, { reason: 'not_available' }), 204)));

    const list = await adminGet('?q=sospechoso&reason=fraud');
    expect(list).toMatchObject({ total: 1, items: [{ status: 'open', reportCount: 3, reasons: { fraud: 1, not_available: 2 }, property: { id, slug, status: 'published' }, owner: { id: owner.userId } }] });
    expect((await adminGet('?reason=other')).total).toBe(0);
    expect(await adminGet('/stats')).toEqual({ open: 1, resolved: 0 });
    // También por la ciudad del anuncio, en mayúsculas o minúsculas.
    expect(await adminGet(`?q=${encodeURIComponent('ZÚRICH')}&reason=fraud`)).toMatchObject({ total: 1, items: [{ property: { id } }] });
    expect(await adminGet('?q=Ginebra&reason=fraud')).toMatchObject({ total: 0, items: [] });
    const detail = await adminGet(`/${list.items[0].id}`);
    expect(detail.reports).toHaveLength(3);
    expect(detail.reports.map((item: { reporter: { id: string } | null }) => item.reporter?.id ?? null).sort()).toEqual([null, null, reporter.userId].sort());

    const notices = await noticesOf(admin.userId);
    expect(notices.filter((notice) => notice.type === 'property_reported')).toHaveLength(1);
  });

  it('abre un único caso aunque las primeras denuncias lleguen a la vez', async () => {
    const { slug } = await publishedListing(t, owner, admin);
    await Promise.all(Array.from({ length: 5 }, () => expectStatus(report(slug, { reason: 'fraud' }), 204)));
    expect(await t.prisma.propertyReportCase.findMany()).toMatchObject([{ reportCount: 5 }]);
  });

  it('valida los datos, el origen, el anuncio y el límite por hora', async () => {
    const { slug } = await publishedListing(t, owner, admin);
    const pending = await listingInReview(t, owner);
    expect((await report(slug, { reason: 'x' })).status).toBe(400);
    expect((await report(slug, { reason: 'other' })).status).toBe(400);
    expect((await report(slug, { reason: 'fraud', details: 'corto' })).status).toBe(400);
    expect((await report(pending, { reason: 'fraud' })).status).toBe(404);
    const own = await report(slug, { reason: 'fraud' }, owner.accessToken);
    expect([own.status, errorReason(own)]).toEqual([403, 'own_property']);
    // La sexta petición de la hora se rechaza.
    expect((await report(slug, { reason: 'fraud' })).status).toBe(429);
    t.throttler.reset();
    expect((await client(t).raw.post(`/api/v1/properties/${slug}/reports`).set('Origin', 'https://otro.example').send({ reason: 'fraud' })).status).toBe(403);
    expect(await t.prisma.propertyReportCase.count()).toBe(0);
  });

  it('solo administración ve los casos, y el anunciante no sabe quién denunció', async () => {
    const reporter = await register(t, { name: 'Persona Denunciante' });
    const { id, slug } = await publishedListing(t, owner, admin);
    await expectStatus(report(slug, { reason: 'fraud' }, reporter.accessToken), 204);
    const { id: caseId } = (await adminGet()).items[0];
    expect((await client(t).get('/admin/property-reports')).status).toBe(401);
    for (const path of ['', '/stats', `/${caseId}`]) {
      expect((await client(t).get(`/admin/property-reports${path}`).set(bearer(owner.accessToken))).status).toBe(403);
    }
    expect((await client(t).post(`/admin/property-reports/${caseId}/resolve`).set(bearer(owner.accessToken)).send({ decision: 'dismiss' })).status).toBe(403);

    await expectStatus(resolve(caseId, { decision: 'suspend', note: 'Precio engañoso.', internalNote: 'Denunció Persona Denunciante' }), 200);
    await drain();
    const own = (await expectStatus(client(t).get(`/advertiser/properties/${id}`).set(bearer(owner.accessToken)), 200)).body;
    const notices = (await expectStatus(client(t).get('/me/notifications').set(bearer(owner.accessToken)), 200)).body;
    const exported = (await expectStatus(client(t).get('/users/me/export').set(bearer(owner.accessToken)), 200)).body;
    expect(JSON.stringify([own, notices, exported])).not.toContain('Denunciante');
    expect(own).toMatchObject({ status: 'suspended', rejectionReason: 'Precio engañoso.' });
    expect(notices.items.map((notice: { type: string }) => notice.type)).toContain('property_paused');
    // Quien denunció sí puede exportar su denuncia, sin las notas internas.
    const mine = (await expectStatus(client(t).get('/users/me/export').set(bearer(reporter.accessToken)), 200)).body;
    expect(mine.propertyReports).toMatchObject([{ reason: 'fraud', case: { status: 'upheld' } }]);
    expect(JSON.stringify(mine)).not.toContain('internal');
  });

  it('resuelve una sola vez, avisa a quien denunció y permite un caso nuevo', async () => {
    const { slug } = await publishedListing(t, owner, admin);
    const reporter = await register(t);
    await expectStatus(report(slug, { reason: 'fraud' }, reporter.accessToken), 204);
    const { id } = (await adminGet()).items[0];
    await drain();

    expect((await resolve(id, { decision: 'suspend' })).status).toBe(400);
    const stale = await resolve(id, { decision: 'dismiss', expectedReportCount: 9 });
    expect([stale.status, errorCode(stale)]).toEqual([409, 'stale_report_case']);
    const results = await Promise.all([1, 2].map(() => resolve(id, { decision: 'dismiss', expectedReportCount: 1 })));
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(results.find((res) => res.status === 200)!.body).toMatchObject({ status: 'dismissed', resolvedBy: { id: admin.userId } });

    expect((await noticesOf(reporter.userId)).map((notice) => notice.type)).toEqual(['report_dismissed']);
    const [notice] = (await noticesOf(admin.userId)).filter((item) => item.type === 'property_reported');
    expect(notice.resolvedAt).not.toBeNull();

    await expectStatus(report(slug, { reason: 'fraud' }, reporter.accessToken), 204);
    expect(await adminGet('/stats')).toEqual({ open: 1, resolved: 1 });
    expect((await adminGet('?status=resolved')).items).toMatchObject([{ id }]);
  });

  it('si la suspensión falla no resuelve el caso', async () => {
    const { id: propertyId, slug } = await publishedListing(t, owner, admin);
    await expectStatus(report(slug, { reason: 'fraud' }), 204);
    const { id } = (await adminGet()).items[0];
    await expectStatus(client(t).post(`/advertiser/properties/${propertyId}/status`).set(bearer(owner.accessToken)).send({ status: 'paused' }), 200);
    const failed = await resolve(id, { decision: 'suspend', note: 'Motivo' });
    expect([failed.status, errorCode(failed)]).toEqual([409, 'invalid_status_transition']);
    expect(await adminGet(`/${id}`)).toMatchObject({ status: 'open', property: { status: 'paused' } });
    await expectStatus(resolve(id, { decision: 'uphold' }), 200);
  });

  it('el caso sobrevive al borrado del anuncio y de las cuentas', async () => {
    const scammer = await verifiedAdvertiser(t, admin, 'business');
    const { id: propertyId, slug } = await publishedListing(t, scammer, admin, { title: 'Anuncio borrado' });
    const reporter = await register(t);
    await expectStatus(report(slug, { reason: 'fraud', details: 'Fotos copiadas de otro portal.' }, reporter.accessToken), 204);
    const { id } = (await adminGet()).items[0];
    await expectStatus(client(t).delete(`/advertiser/properties/${propertyId}`).set(bearer(scammer.accessToken)), [200, 204]);
    const gone = await resolve(id, { decision: 'suspend', note: 'Motivo' });
    expect([gone.status, errorCode(gone)]).toEqual([409, 'property_deleted']);
    for (const user of [scammer, reporter]) {
      await expectStatus(client(t).delete('/users/me').set(bearer(user.accessToken)).send({ password: user.password }), [200, 204]);
    }
    expect(await adminGet(`/${id}`)).toMatchObject({ propertyTitle: 'Anuncio borrado', property: null, owner: null, reports: [{ reporter: null, details: 'Fotos copiadas de otro portal.' }] });
    await expectStatus(resolve(id, { decision: 'uphold' }), 200);
    await drain();
  });

  it('limita lo que se guarda por caso y borra los resueltos pasado un año', async () => {
    const { slug } = await publishedListing(t, owner, admin);
    await expectStatus(report(slug, { reason: 'fraud' }), 204);
    await t.prisma.propertyReportCase.updateMany({ data: { reportCount: MAX_REPORTS_PER_CASE } });
    await expectStatus(report(slug, { reason: 'fraud' }), 204);
    expect(await t.prisma.propertyReport.count()).toBe(1);

    const reports = t.app.get(ReportsService);
    const later = new Date(Date.now() + 366 * 24 * 60 * 60 * 1000);
    expect(await reports.purgeResolved(later)).toBe(0);
    await expectStatus(resolve((await adminGet()).items[0].id, { decision: 'dismiss' }), 200);
    expect(await reports.purgeResolved()).toBe(0);
    expect(await reports.purgeResolved(later)).toBe(1);
    expect(await t.prisma.propertyReport.count()).toBe(0);
    await drain();
  });

  it('ordena, busca y pagina los casos', async () => {
    const other = await verifiedAdvertiser(t, admin, 'business');
    const [a, b] = [await publishedListing(t, owner, admin, { title: 'Loft Alfa' }), await publishedListing(t, other, admin, { title: 'Loft Beta' })];
    await expectStatus(report(a.slug, { reason: 'fraud' }), 204);
    await expectStatus(report(a.slug, { reason: 'fraud' }), 204);
    await expectStatus(report(b.slug, { reason: 'other', details: 'Datos de otra persona.' }), 204);
    const titles = async (query: string) => (await adminGet(`?${query}`)).items.map((item: { propertyTitle: string }) => item.propertyTitle);
    expect(await titles('')).toEqual(['Loft Beta', 'Loft Alfa']);
    expect(await titles('sortBy=reportCount')).toEqual(['Loft Alfa', 'Loft Beta']);
    expect(await titles('sortBy=openedAt&sortOrder=asc')).toEqual(['Loft Alfa', 'Loft Beta']);
    expect(await titles('q=BETA')).toEqual(['Loft Beta']);
    expect(await titles(`q=${encodeURIComponent(other.email)}`)).toEqual(['Loft Beta']);
    expect(await titles('q=nada')).toEqual([]);
    expect(await adminGet('?pageSize=1&page=2')).toMatchObject({ total: 2, totalPages: 2, items: [{ propertyTitle: 'Loft Alfa' }] });
    expect(await adminGet('?page=99')).toMatchObject({ total: 2, items: [] });
  });

  it('cuenta los casos justificados anteriores del anunciante', async () => {
    const repeat = await verifiedAdvertiser(t, admin, 'business');
    const { slug } = await publishedListing(t, repeat, admin);
    const openCase = async () => {
      await expectStatus(report(slug, { reason: 'fraud' }), 204);
      return (await adminGet()).items[0].id as string;
    };
    for (const decision of ['uphold', 'dismiss']) await expectStatus(resolve(await openCase(), { decision }), 200);
    expect(await adminGet(`/${await openCase()}`)).toMatchObject({ ownerUpheldCases: 1 });
    await drain();
  });

  it('una sesión caducada cuenta como visitante y las entradas extrañas nunca dan error 500', async () => {
    const { id, slug } = await publishedListing(t, owner, admin);
    await expectStatus(report(slug, { reason: 'fraud' }, 'no.es.valido'), 204);
    // Los enlaces antiguos usan el id del anuncio.
    await expectStatus(report(id, { reason: 'fraud', details: '<script>alert(1)</script> 🏠 «ñ»' }), 204);
    const detail = await adminGet(`/${(await adminGet()).items[0].id}`);
    expect(detail.reports.map((item: { reporter: unknown }) => item.reporter)).toEqual([null, null]);
    expect(detail.reports[0].details).toBe('<script>alert(1)</script> 🏠 «ñ»');
    expect((await report(slug, { reason: 'fraud', details: 'Texto con nulo \u0000 dentro' })).status).toBeLessThan(500);
    expect((await report(slug, { reason: 'fraud', details: 0 })).status).toBe(400);
    const auth = bearer(admin.accessToken);
    expect((await client(t).get('/admin/property-reports/no-es-uuid').set(auth)).status).toBe(400);
    expect((await client(t).get('/admin/property-reports/00000000-0000-4000-8000-000000000000').set(auth)).status).toBe(404);
    expect((await resolve('00000000-0000-4000-8000-000000000000', { decision: 'dismiss' })).status).toBe(404);
    expect((await client(t).get('/admin/property-reports?page=999999999999999999').set(auth)).status).toBeLessThan(500);
    expect((await client(t).get('/admin/property-reports?q=%00').set(auth)).status).toBeLessThan(500);
  });
});
