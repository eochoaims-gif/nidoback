import { PropertyExpirationScheduler } from '../../src/modules/properties/property-expiration.scheduler';
import { bearer, client, errorCode, errorReason, register, type Session } from './support/api';
import { adminSession, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { completeListing } from './support/flows';
import { PDF_MINIMAL, PNG_1PX } from './support/api';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

interface HistoryItem { action: string; fromStatus: string | null; toStatus: string; note: string | null; actor: { id: string; role: string } | null; bulkId: string | null }

describe('Administración de propiedades (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let advertiser: Session;
  let cheap: string;
  let expensive: string;
  let pending: string;

  const asAdmin = () => bearer(admin.accessToken);
  const list = (query: string) => client(t).get(`/admin/properties?${query}`).set(asAdmin());
  const ids = async (query: string) => ((await expectStatus(list(query), 200)).body.items as { id: string }[]).map((item) => item.id);
  const detail = async (id: string) => (await expectStatus(client(t).get(`/admin/properties/${id}`).set(asAdmin()), 200)).body;
  const history = async (id: string) => (await expectStatus(client(t).get(`/admin/properties/${id}/history`).set(asAdmin()), 200)).body as HistoryItem[];
  const setStatus = (id: string, body: object) => client(t).post(`/admin/properties/${id}/status`).set(asAdmin()).send(body);
  const bulk = (path: string, body: object) => client(t).post(`/admin/properties/${path}`).set(asAdmin()).send(body);

  async function waitForNotification(type: string, propertyId: string) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const found = await t.prisma.notification.findFirst({ where: { userId: advertiser.userId, type: type as never, propertyId } });
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`No llegó la notificación ${type}`);
  }

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    advertiser = await verifiedAdvertiser(t, admin, 'enterprise');
    cheap = (await publishedListing(t, advertiser, admin, { title: 'Ático barato', salePrice: 500_000 })).id;
    expensive = (await publishedListing(t, advertiser, admin, { title: 'Villa cara', salePrice: 5_000_000, bedrooms: 8 })).id;
    pending = await listingInReview(t, advertiser, { title: 'Casa pendiente', salePrice: 900_000 });
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  it('la administración descarga los documentos privados del anuncio y queda registrado', async () => {
    const auth = bearer(advertiser.accessToken);
    const { id } = (await expectStatus(client(t).post('/advertiser/properties').set(auth).send(completeListing()), 201)).body as { id: string };
    const upload = (kind: string, body: Buffer, filename: string, contentType: string) =>
      expectStatus(client(t).post(`/advertiser/properties/${id}/media`).set(auth).field('kind', kind).attach('file', body, { filename, contentType }), 201);
    await upload('document', PDF_MINIMAL, 'plano.pdf', 'application/pdf');
    await upload('image', PNG_1PX, 'fachada.png', 'image/png');

    const { documents, images } = await detail(id);
    expect(documents).toEqual([expect.objectContaining({ url: null, originalName: 'plano.pdf', mimeType: 'application/pdf', size: PDF_MINIMAL.length })]);
    const path = `/admin/properties/${id}/media/${documents[0].id}/file`;

    await expectStatus(client(t).get(`/admin/properties/${id}/media/${images[0].id}/file`).set(asAdmin()), 200);
    const res = await expectStatus(client(t).get(path).set(asAdmin()), 200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment;.*plano\.pdf/);

    // El archivo debe ser de ese anuncio, y solo entra la administración.
    const wrong = await client(t).get(`/admin/properties/${cheap}/media/${documents[0].id}/file`).set(asAdmin());
    expect([wrong.status, errorCode(wrong), errorReason(wrong)]).toEqual([404, 'not_found', 'media_not_found']);
    expect((await client(t).get(path).set(auth)).status).toBe(403);
    expect((await client(t).get(path)).status).toBe(401);

    // Solo se registra el documento privado, no la imagen pública.
    let rows: { userId: string | null; actorId: string | null; detail: string | null }[] = [];
    for (let attempt = 0; attempt < 100 && !rows.length; attempt++) {
      rows = await t.prisma.securityAuditLog.findMany({ where: { event: 'property_document_viewed' } });
      if (!rows.length) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(rows).toEqual([expect.objectContaining({ userId: advertiser.userId, actorId: admin.userId, detail: `property=${id} media=${documents[0].id}` })]);

    await t.prisma.property.delete({ where: { id } }); // los recuentos de las demás pruebas no cambian
  });

  it('devuelve la fila ligera, sin descripción ni archivos', async () => {
    const res = await expectStatus(list('pageSize=100'), 200);
    expect(res.body).toMatchObject({ total: 3, page: 1, pageSize: 100, totalPages: 1 });
    const row = res.body.items.find((item: { id: string }) => item.id === cheap);
    expect(row).toMatchObject({
      status: 'published', price: 500_000, mediaCount: { images: 1, videos: 0, documents: 0 }, completion: { percentage: 100 },
      availableTransitions: ['suspended'],
      owner: { id: advertiser.userId, email: advertiser.email, kind: 'owner', verificationStatus: 'approved', planId: 'enterprise' },
    });
    expect(row.thumbnailUrl).toEqual(expect.any(String));
    for (const key of ['description', 'images', 'media', 'contactEmail', 'address']) expect(row).not.toHaveProperty(key);
  });

  it('ordena y filtra', async () => {
    expect(await ids('sortBy=price&sortOrder=asc')).toEqual([cheap, pending, expensive]);
    expect(await ids('sortBy=price&sortOrder=desc&pageSize=1&page=2')).toEqual([pending]);
    expect(await ids('sortBy=title&sortOrder=asc')).toHaveLength(3);
    // Sin fecha de publicación: al final en ambos sentidos.
    expect((await ids('sortBy=publishedAt&sortOrder=asc')).at(-1)).toBe(pending);
    expect((await ids('sortBy=publishedAt&sortOrder=desc')).at(-1)).toBe(pending);

    expect(await ids('status=in_review,draft')).toEqual([pending]);
    expect(await ids('minPrice=600000&maxPrice=1000000')).toEqual([pending]);
    expect(await ids('minBedrooms=5')).toEqual([expensive]);
    expect(await ids(`q=${encodeURIComponent('villa')}`)).toEqual([expensive]);
    expect(await ids(`q=${cheap}`)).toEqual([cheap]);
    expect(await ids(`q=${encodeURIComponent(advertiser.email)}`)).toHaveLength(3);
    expect(await ids('hasImages=false')).toEqual([]);
    expect(await ids('hasImages=true&featured=false')).toHaveLength(3);
    expect(await ids(`city=${encodeURIComponent('ZÚRICH')}&postalCode=87&operation=venta&propertyType=casa`)).toHaveLength(3);
    expect(await ids('advertiserKind=agency')).toEqual([]);
    expect(await ids('advertiserKind=owner,agency&verificationStatus=approved&planId=enterprise')).toHaveLength(3);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
    expect(await ids(`createdFrom=${today}&createdTo=${today}`)).toHaveLength(3);
    expect(await ids(`updatedBefore=${today}`)).toEqual([]);
    expect(await ids(`publishedFrom=${today}`)).toHaveLength(2);
  });

  it('rechaza parámetros no válidos y rangos invertidos', async () => {
    for (const query of ['pageSize=101', 'sortBy=password', 'featured=quizas', 'createdFrom=2026-02-30', 'status=nope', 'minPrice=99999999999', 'otro=1']) {
      expect((await list(query)).status).toBe(400);
    }
    for (const query of ['minPrice=2&maxPrice=1', 'createdFrom=2026-02-02&createdTo=2026-02-01']) {
      const res = await list(query);
      expect(res.status).toBe(400);
      expect(errorCode(res)).toBe('invalid_range');
    }
  });

  it('indicadores por estado', async () => {
    const res = await expectStatus(client(t).get('/admin/properties/stats').set(asAdmin()), 200);
    expect(res.body).toMatchObject({ total: 3, byStatus: { published: 2, in_review: 1, draft: 0, sold: 0 } });
  });

  it('solo para administradores', async () => {
    const auth = bearer(advertiser.accessToken);
    const body = { action: 'pause', note: 'x', selection: { mode: 'ids', ids: [cheap] } };
    expect((await client(t).get('/admin/properties/stats').set(auth)).status).toBe(403);
    expect((await client(t).get(`/admin/properties/${cheap}/history`).set(auth)).status).toBe(403);
    expect((await client(t).post('/admin/properties/bulk').set(auth).send(body)).status).toBe(403);
    expect((await client(t).post(`/admin/properties/${cheap}/status`).set(auth).send({ action: 'pause', note: 'x' })).status).toBe(403);
  });

  it('pausa y reactiva con aviso, historial y control de cambios simultáneos', async () => {
    const before = await detail(cheap);
    expect(before.owner).toMatchObject({ id: advertiser.userId, kind: 'owner', planId: 'enterprise' });
    expect(before.owner).toHaveProperty('phone');
    expect((await setStatus(cheap, { action: 'pause' })).status).toBe(400);
    expect((await setStatus(cheap, { action: 'pause', note: '   ' })).status).toBe(400);

    const paused = await expectStatus(setStatus(cheap, { action: 'pause', note: 'Fotos incorrectas', expectedUpdatedAt: before.updatedAt }), 200);
    expect(paused.body).toMatchObject({ status: 'suspended', availableTransitions: ['published'], moderationNote: 'Fotos incorrectas' });
    expect((await waitForNotification('property_paused', cheap)).params).toEqual({ propertyTitle: 'Ático barato', feedback: 'Fotos incorrectas' });

    const outdated = await setStatus(cheap, { action: 'reactivate', expectedUpdatedAt: before.updatedAt });
    expect(outdated.status).toBe(409);
    expect(errorCode(outdated)).toBe('stale_property');

    await expectStatus(setStatus(cheap, { action: 'reactivate', expectedUpdatedAt: paused.body.updatedAt }), 200);
    await waitForNotification('property_reactivated', cheap);
    const again = await setStatus(cheap, { action: 'reactivate' });
    expect(errorCode(again)).toBe('invalid_status_transition');

    const items = await history(cheap);
    expect(items.map((item) => item.action)).toEqual(['reactivated', 'paused', 'approved', 'submitted']);
    expect(items[1]).toMatchObject({ fromStatus: 'published', toStatus: 'suspended', note: 'Fotos incorrectas', actor: { id: admin.userId, role: 'ADMIN' }, bulkId: null });
    expect(items[3].actor).toMatchObject({ id: advertiser.userId, role: 'ADVERTISER' });
  });

  it('dos administradores a la vez: solo se aplica una decisión', async () => {
    const { updatedAt } = await detail(pending);
    const review = (decision: string) =>
      client(t).post(`/admin/properties/${pending}/review`).set(asAdmin()).send({ decision, note: 'Falta información', expectedUpdatedAt: updatedAt });
    const results = await Promise.all([review('reject'), review('request_changes')]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await history(pending)).toHaveLength(2);
  });

  it('destacar queda en el historial solo si cambia', async () => {
    const highlight = (featured: boolean) => client(t).patch(`/admin/properties/${expensive}/highlight`).set(asAdmin()).send({ featured });
    await expectStatus(highlight(true), 200);
    await expectStatus(highlight(true), 200);
    await expectStatus(highlight(false), 200);
    expect((await history(expensive)).map((item) => item.action)).toEqual(['unfeatured', 'featured', 'approved', 'submitted']);
  });

  it('acción masiva por ids: informa de los omitidos', async () => {
    const body = { action: 'pause', note: 'Revisión general', selection: { mode: 'ids', ids: [cheap, expensive, pending, 'n001'] } };
    expect((await expectStatus(bulk('bulk/preview', { ...body, note: undefined }), 200)).body).toEqual({ matched: 3, eligible: 2, asOf: expect.any(String) });
    expect((await detail(cheap)).status).toBe('published');
    expect((await bulk('bulk', { ...body, note: undefined })).status).toBe(400);

    const res = await expectStatus(bulk('bulk', body), 200);
    expect([...res.body.succeeded].sort()).toEqual([cheap, expensive].sort());
    expect(res.body.skipped).toEqual(expect.arrayContaining([
      { id: pending, reason: 'invalid_status_transition' }, { id: 'n001', reason: 'property_not_found' },
    ]));
    expect((await history(expensive))[0]).toMatchObject({ action: 'paused', bulkId: res.body.bulkId });
    expect((await history(cheap))[0].bulkId).toBe(res.body.bulkId);
  });

  it('acción masiva por filtro: mismo formato que la query y comprobación del alcance', async () => {
    const body = { action: 'reactivate', selection: { mode: 'filter', filter: { status: 'suspended,published', minPrice: 100, hasImages: 'true' }, excludeIds: [expensive] } };
    expect((await expectStatus(bulk('bulk/preview', body), 200)).body).toEqual({ matched: 1, eligible: 1, asOf: expect.any(String) });
    expect((await bulk('bulk', body)).status).toBe(400); // falta expectedCount
    expect((await bulk('bulk', { ...body, expectedCount: 1, selection: { mode: 'filter' } })).status).toBe(400);
    expect((await bulk('bulk', { ...body, expectedCount: 1, selection: { mode: 'filter', filter: { ownerEmail: 'x' } } })).status).toBe(400);

    const changed = await bulk('bulk', { ...body, expectedCount: 5 });
    expect(changed.status).toBe(409);
    expect(errorCode(changed)).toBe('bulk_scope_changed');
    expect(changed.body.error.details.count).toBe(1);

    expect((await expectStatus(bulk('bulk', { ...body, expectedCount: 1 }), 200)).body).toMatchObject({ succeeded: [cheap], skipped: [] });
    expect((await detail(expensive)).status).toBe('suspended');
  });

  it('más de 500 anuncios: bulk_too_large', async () => {
    const owner = await register(t);
    await t.prisma.property.createMany({ data: Array.from({ length: 501 }, (_, n) => ({ slug: `masivo-${n}`, title: `Masivo ${n}`, ownerId: owner.userId })) });
    const res = await bulk('bulk', { action: 'approve', expectedCount: 501, selection: { mode: 'filter', filter: { ownerId: owner.userId } } });
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('bulk_too_large');
    await t.prisma.property.deleteMany({ where: { ownerId: owner.userId } });
  });

  it('suspendido: el anunciante ve el motivo, no puede publicarlo, lo corrige y pasa por revisión', async () => {
    const api = client(t);
    const auth = bearer(advertiser.accessToken);
    const path = `/advertiser/properties/${cheap}`;
    const own = (status: string) => api.post(`${path}/status`).set(auth).send({ status });
    await expectStatus(setStatus(cheap, { action: 'pause', note: 'Precio inconsistente' }), 200);

    expect((await expectStatus(api.get(path).set(auth), 200)).body).toMatchObject({
      status: 'suspended', rejectionReason: 'Precio inconsistente', editable: true, publicSlug: null, availableTransitions: ['in_review', 'draft'],
    });
    for (const status of ['published', 'paused']) expect(errorCode(await own(status))).toBe('invalid_status_transition');

    await expectStatus(api.patch(path).set(auth).send({ salePrice: 550_000 }), 200);
    expect((await expectStatus(own('in_review'), 200)).body).toMatchObject({ status: 'in_review', rejectionReason: null });
    await expectStatus(api.post(`/admin/properties/${cheap}/review`).set(asAdmin()).send({ decision: 'approve' }), 200);
    expect((await history(cheap)).slice(0, 4).map((item) => item.action)).toEqual(['approved', 'submitted', 'edited', 'paused']);
  });

  it('pausa del anunciante: la reactiva él al instante y administración no la toca', async () => {
    const own = (status: string) => client(t).post(`/advertiser/properties/${cheap}/status`).set(bearer(advertiser.accessToken)).send({ status });
    await expectStatus(own('paused'), 200);
    expect(errorCode(await setStatus(cheap, { action: 'reactivate' }))).toBe('invalid_status_transition');
    expect((await expectStatus(own('published'), 200)).body.status).toBe('published');
  });

  it('una suspensión simultánea nunca queda pisada por el anunciante', async () => {
    const own = client(t).post(`/advertiser/properties/${cheap}/status`).set(bearer(advertiser.accessToken)).send({ status: 'paused' });
    const results = await Promise.all([own, setStatus(cheap, { action: 'pause', note: 'Reporte' })]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const { status } = await detail(cheap);
    expect(status).toBe(results[1].status === 200 ? 'suspended' : 'paused');
    // Se deja publicado para las pruebas siguientes.
    await t.prisma.property.update({ where: { id: cheap }, data: { status: 'published' } });
  });

  it('registra los vencimientos (sistema) y no reactiva un anuncio vencido', async () => {
    await t.prisma.property.update({ where: { id: expensive }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(errorCode(await setStatus(expensive, { action: 'reactivate' }))).toBe('invalid_status_transition');
    await t.prisma.property.update({ where: { id: expensive }, data: { status: 'paused' } });
    expect(await t.app.get(PropertyExpirationScheduler).run()).toMatchObject({ expired: 1 });
    expect((await history(expensive))[0]).toMatchObject({ action: 'expired', fromStatus: 'paused', toStatus: 'expired', actor: null });
  });

  it('suspender al anunciante suspende sus anuncios, lo registra e impide reactivarlos', async () => {
    const ownPaused = (await publishedListing(t, advertiser, admin, { title: 'Pausado por su dueño' })).id;
    const republish = (status: string) => client(t).post(`/advertiser/properties/${ownPaused}/status`).set(bearer(advertiser.accessToken)).send({ status });
    await expectStatus(republish('paused'), 200);
    await expectStatus(client(t).post(`/admin/advertisers/${advertiser.userId}/review`).set(asAdmin()).send({ decision: 'suspend', feedback: 'Datos falsos' }), 200);
    expect((await history(cheap))[0]).toMatchObject({ action: 'paused', fromStatus: 'published', note: 'Datos falsos', actor: { id: admin.userId } });
    const own = await republish('published');
    expect(own.status).toBe(403);
    expect(errorReason(own)).toBe('verification_required');
    const res = await setStatus(cheap, { action: 'reactivate' });
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('owner_not_active');
    const preview = await expectStatus(bulk('bulk/preview', { action: 'reactivate', selection: { mode: 'ids', ids: [cheap] } }), 200);
    expect(preview.body).toEqual({ matched: 1, eligible: 0, asOf: expect.any(String) });
  });
});
