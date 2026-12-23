import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { bearer, client, errorCode, errorReason, PNG_1PX, register, type Session } from './support/api';
import { adminSession, completeListing, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { PropertyExpirationScheduler } from '../../src/modules/properties/property-expiration.scheduler';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

describe('Del registro del anunciante al catálogo público (e2e)', () => {
  let t: TestApp;
  let admin: Session;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  it('recorre el flujo completo: verificación → plan → anuncio → moderación → catálogo', async () => {
    const api = client(t);
    const advertiser = await register(t, { name: 'Jonas Keller', intent: 'publicar', profile: 'particular' });
    const auth = bearer(advertiser.accessToken);

    // 1. Un anuncio completo no puede enviarse a revisión sin verificación.
    const draft = await expectStatus(api.post('/advertiser/properties').set(auth).send(completeListing()), 201);
    expect(draft.body.status).toBe('draft');
    const id = draft.body.id as string;

    const withoutImage = await api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'in_review' });
    expect(withoutImage.status).toBe(422);
    expect(errorCode(withoutImage)).toBe('property_incomplete');
    expect(withoutImage.body.error.details.issues).toEqual(['images']);

    const uploaded = await expectStatus(api.post(`/advertiser/properties/${id}/media`).set(auth).field('kind', 'image').attach('file', PNG_1PX, { filename: 'fachada.png', contentType: 'image/png' }), 201);
    // Las fotos se guardan siempre en WebP (conversión en el servidor).
    expect(JSON.stringify(uploaded.body)).toMatch(/"mimeType":"image\/webp"/);
    expect(JSON.stringify(uploaded.body)).toMatch(/"fileName":"fachada\.webp"/);
    expect(JSON.stringify(uploaded.body)).toMatch(/\.webp"/);
    const unverified = await api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'in_review' });
    expect(unverified.status).toBe(403);
    expect(errorReason(unverified)).toBe('verification_required');

    // 2. Verificación: el anunciante la solicita y un administrador la aprueba.
    const incomplete = await api.post('/me/advertiser/verification/submit').set(auth);
    expect(incomplete.status).toBe(422);

    await expectStatus(
      api.patch('/me/advertiser').set(auth).send({
        kind: 'owner',
        fields: { legalName: 'Jonas Keller', contactEmail: 'jonas@e2e.nido.test', phone: '+41 44 000 00 00', canton: 'ZH' },
        acceptedDeclaration: true,
      }),
      200,
    );
    await expectStatus(api.post('/me/advertiser/documents?kind=identity').set(auth).attach('file', Buffer.from('%PDF-1.4\n%%EOF\n'), { filename: 'id.pdf', contentType: 'application/pdf' }), 201);
    const submitted = await expectStatus(api.post('/me/advertiser/verification/submit').set(auth), [200, 201]);
    expect(submitted.body.verification.status).toBe('in_review');

    const pending = await expectStatus(api.get('/admin/advertisers?status=in_review').set(bearer(admin.accessToken)), 200);
    expect(pending.body.items.map((item: { userId: string }) => item.userId)).toContain(advertiser.userId);

    const approved = await expectStatus(api.post(`/admin/advertisers/${advertiser.userId}/review`).set(bearer(admin.accessToken)).send({ decision: 'approve' }), [200, 201]);
    expect(approved.body.verification.status).toBe('approved');

    // 3. Sin plan todavía no puede publicar; con plan, sí.
    const noPlan = await api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'in_review' });
    expect(noPlan.status).toBe(422);
    expect(errorCode(noPlan)).toBe('plan_required');

    await expectStatus(api.put('/me/advertiser/plan').set(auth).send({ planId: 'private' }), 200);
    const inReview = await expectStatus(api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'in_review' }), 200);
    expect(inReview.body.status).toBe('in_review');

    // 4. Mientras está en revisión no es público ni editable.
    const catalogBefore = await expectStatus(api.get('/properties'), 200);
    expect(catalogBefore.body.items.map((item: { id: string }) => item.id)).not.toContain(id);
    expect((await api.put(`/advertiser/properties/${id}`).set(auth).send(completeListing({ title: 'Cambio' }))).status).toBe(409);

    // 5. Moderación: pedir cambios exige una nota; aprobar lo publica.
    expect((await api.post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'request_changes' })).status).toBe(400);
    const published = await expectStatus(api.post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'approve' }), [200, 201]);
    expect(published.body.status).toBe('published');

    // 6. Catálogo público: aparece con los filtros del frontend y la ficha se sirve por slug.
    const catalog = await expectStatus(api.get('/properties?operation=sale&type=house&city=Zúrich&minPrice=1000000'), 200);
    const listed = catalog.body.items.find((item: { id: string }) => item.id === id);
    expect(listed).toBeDefined();
    expect(catalog.body.total).toBe(1);
    expect((await api.get('/properties?operation=rent')).body.items).toHaveLength(0);

    const detail = await expectStatus(api.get(`/properties/${listed.slug}`), 200);
    expect(detail.body.title).toBe('Casa luminosa con jardín en Küsnacht');
    expect(JSON.stringify(detail.body)).not.toMatch(/ownerId|passwordHash|moderationNote/);
    expect(detail.headers['cache-control'] ?? '').not.toMatch(/no-store/);

    // La imagen se sirve como archivo estático con nosniff.
    const imageUrl = new URL(JSON.stringify(detail.body).match(/"(https?:\/\/[^"]+\/media\/[^"]+)"/)![1]);
    const image = await request(t.http).get(imageUrl.pathname);
    expect(image.status).toBe(200);
    expect(image.headers['x-content-type-options']).toBe('nosniff');

    // 7. El anunciante recibe notificaciones de la moderación.
    const notifications = await expectStatus(api.get('/me/notifications').set(auth), 200);
    expect(JSON.stringify(notifications.body)).toMatch(/approved|published|aprob/i);
  });

  it('pausar, reactivar y vender cambian la visibilidad en el catálogo', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin);
    const auth = bearer(advertiser.accessToken);
    const { id, slug } = await publishedListing(t, advertiser, admin, { title: 'Ático con terraza en Lugano', propertyType: 'penthouse', salePrice: 2_400_000 });
    const visible = async () => (await api.get('/properties?type=penthouse')).body.items.some((item: { id: string }) => item.id === id);

    expect(await visible()).toBe(true);
    await expectStatus(api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'paused' }), 200);
    expect(await visible()).toBe(false);
    expect((await api.get(`/properties/${slug}`)).status).toBe(404);

    await expectStatus(api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'published' }), 200);
    expect(await visible()).toBe(true);

    // Una venta no puede marcarse como alquilada.
    const rented = await api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'rented' });
    expect(rented.status).toBe(409);
    expect(errorCode(rented)).toBe('invalid_status_transition');

    await expectStatus(api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'sold' }), 200);
    expect(await visible()).toBe(false);
  });

  it('respeta el cupo del plan: el plan particular admite un anuncio activo', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'private');
    const auth = bearer(advertiser.accessToken);
    const first = await listingInReview(t, advertiser);

    const second = await expectStatus(api.post('/advertiser/properties').set(auth).send(completeListing({ title: 'Segundo anuncio' })), 201);
    await expectStatus(api.post(`/advertiser/properties/${second.body.id}/media`).set(auth).field('kind', 'image').attach('file', PNG_1PX, { filename: 'a.png', contentType: 'image/png' }), 201);
    const overQuota = await api.post(`/advertiser/properties/${second.body.id}/status`).set(auth).send({ status: 'in_review' });
    expect(overQuota.status).toBe(422);
    expect(errorCode(overQuota)).toBe('plan_limit_reached');

    // Al retirar el primero de revisión se libera el cupo.
    await expectStatus(api.post(`/advertiser/properties/${first}/status`).set(auth).send({ status: 'draft' }), 200);
    await expectStatus(api.post(`/advertiser/properties/${second.body.id}/status`).set(auth).send({ status: 'in_review' }), 200);
  });

  it('expone el cupo y permite al administrador cambiar el plan con las mismas reglas', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'private');
    const auth = bearer(advertiser.accessToken);
    expect((await expectStatus(api.get('/me/advertiser/quota').set(auth), 200)).body).toEqual({ planId: 'private', planActive: true, limit: 1, used: 0, remaining: 1 });
    await listingInReview(t, advertiser);
    expect((await api.get('/me/advertiser/quota').set(auth)).body).toMatchObject({ limit: 1, used: 1, remaining: 0 });

    // Asignación por el administrador (p. ej. un plan de cortesía).
    const adminAuth = bearer(admin.accessToken);
    const assigned = await expectStatus(api.put(`/admin/advertisers/${advertiser.userId}/plan`).set(adminAuth).send({ planId: 'starter' }), 200);
    expect(assigned.body.plan.id).toBe('starter');
    expect((await api.get('/me/advertiser/quota').set(auth)).body).toMatchObject({ planId: 'starter', limit: 10, used: 1, remaining: 9 });

    // Reglas: plan inexistente o inactivo → 404; el anunciante no usa rutas de admin → 403.
    expect(errorCode(await api.put(`/admin/advertisers/${advertiser.userId}/plan`).set(adminAuth).send({ planId: 'nope' }))).toBe('not_found');
    expect((await api.put(`/admin/advertisers/${advertiser.userId}/plan`).set(auth).send({ planId: 'business' })).status).toBe(403);

    // Un plan desactivado deja de servir para publicar y el cupo lo indica.
    await expectStatus(api.patch('/admin/plans/starter').set(adminAuth).send({ active: false }), 200);
    expect((await api.get('/me/advertiser/quota').set(auth)).body).toMatchObject({ planId: 'starter', planActive: false });
    await expectStatus(api.patch('/admin/plans/starter').set(adminAuth).send({ active: true }), 200);
  });

  it('plan particular: avisa 7 días antes de caducar (una sola vez) y después lo retira del catálogo', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'private');
    const { id, slug } = await publishedListing(t, advertiser, admin);
    const scheduler = t.app.get(PropertyExpirationScheduler);
    const expiresAt = (await t.prisma.property.findUniqueOrThrow({ where: { id } })).expiresAt!;
    // Plan particular: 60 días desde la aprobación.
    expect(Math.round((expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(60);

    const notices = () => t.prisma.notification.count({ where: { userId: advertiser.userId, type: 'property_expiring', propertyId: id } });
    const waitForNotices = async (expected: number) => {
      for (let i = 0; i < 50 && (await notices()) !== expected; i++) await new Promise((resolve) => setTimeout(resolve, 20));
      return notices();
    };

    // 10 días antes: todavía no avisa.
    await scheduler.run(new Date(expiresAt.getTime() - 10 * 86_400_000));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await notices()).toBe(0);
    // 3 días antes: avisa una vez, aunque la tarea se ejecute de nuevo.
    await scheduler.run(new Date(expiresAt.getTime() - 3 * 86_400_000));
    expect(await waitForNotices(1)).toBe(1);
    await scheduler.run(new Date(expiresAt.getTime() - 2 * 86_400_000));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await notices()).toBe(1);
    const inbox = await expectStatus(api.get('/me/notifications').set(bearer(advertiser.accessToken)), 200);
    expect(JSON.stringify(inbox.body)).toContain('property_expiring');

    // Al caducar pasa a `expired` y deja de verse en el catálogo.
    await scheduler.run(new Date(expiresAt.getTime() + 1000));
    expect((await t.prisma.property.findUniqueOrThrow({ where: { id } })).status).toBe('expired');
    expect((await api.get(`/properties/${slug}`)).status).toBe(404);
  });

  it('al borrar un anuncio se eliminan sus fotos del almacenamiento', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const auth = bearer(advertiser.accessToken);
    const created = await expectStatus(api.post('/advertiser/properties').set(auth).send(completeListing({ title: 'Se borrará' })), 201);
    const id = created.body.id as string;
    const keys: string[] = [];
    for (const name of ['a.png', 'b.png']) {
      const upload = await expectStatus(api.post(`/advertiser/properties/${id}/media`).set(auth).field('kind', 'image').attach('file', PNG_1PX, { filename: name, contentType: 'image/png' }), 201);
      keys.push(new URL(upload.body.url).pathname.replace(/^\/media\//, ''));
    }
    const stored = await t.prisma.storedFile.findMany({ where: { storageKey: { in: keys } } });
    expect(stored).toHaveLength(2);
    for (const key of keys) expect((await request(t.http).get(`/media/${key}`)).status).toBe(200);

    await expectStatus(api.delete(`/advertiser/properties/${id}`).set(auth), 204);
    expect(await t.prisma.storedFile.count({ where: { storageKey: { in: keys } } })).toBe(0);
    for (const key of keys) expect((await request(t.http).get(`/media/${key}`)).status).toBe(404);
  });

  it('cada anuncio guarda sus archivos en su propia carpeta, también al duplicarlo', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const auth = bearer(advertiser.accessToken);
    const id = (await expectStatus(api.post('/advertiser/properties').set(auth).send(completeListing({ title: 'Con carpeta' })), 201)).body.id as string;
    const media = `/advertiser/properties/${id}/media`;
    await expectStatus(api.post(media).set(auth).field('kind', 'image').attach('file', PNG_1PX, { filename: 'a.png', contentType: 'image/png' }), 201);
    await expectStatus(api.post(media).set(auth).field('kind', 'document').attach('file', Buffer.from('%PDF-1.4\n%%EOF\n'), { filename: 'plano.pdf', contentType: 'application/pdf' }), 201);

    const foldersOf = async (propertyId: string) =>
      (await t.prisma.storedFile.findMany({ where: { propertyMedia: { propertyId } } })).map((file) => file.storageKey.slice(0, file.storageKey.lastIndexOf('/'))).sort();
    expect(await foldersOf(id)).toEqual([`properties/${id}/documents`, `properties/${id}/images`]);

    const copyId = (await expectStatus(api.post(`/advertiser/properties/${id}/duplicate`).set(auth), 201)).body.id as string;
    expect(copyId).not.toBe(id);
    expect(await foldersOf(copyId)).toEqual([`properties/${copyId}/documents`, `properties/${copyId}/images`]);

    // Borrar el original quita su carpeta y no toca la de la copia.
    const root = process.env.STORAGE_LOCAL_DIR!;
    const exists = (visibility: string, propertyId: string) => existsSync(join(root, visibility, 'properties', propertyId));
    expect([exists('public', id), exists('private', id)]).toEqual([true, true]);
    await expectStatus(api.delete(`/advertiser/properties/${id}`).set(auth), 204);
    expect([exists('public', id), exists('private', id)]).toEqual([false, false]);
    expect([exists('public', copyId), exists('private', copyId)]).toEqual([true, true]);
  });

  it('subida directa de vídeos: con almacenamiento local responde que no está disponible', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const auth = bearer(advertiser.accessToken);
    const created = await expectStatus(api.post('/advertiser/properties').set(auth).send(completeListing({ title: 'Con vídeo' })), 201);
    const id = created.body.id as string;

    const res = await api.post(`/advertiser/properties/${id}/media/direct-upload`).set(auth).send({ fileName: 'tour.mp4', mimeType: 'video/mp4', size: 1000 });
    expect(res.status).toBe(409);
    expect(errorReason(res) ?? errorCode(res)).toBe('direct_upload_unavailable');
    // Validación de lo declarado y de la propiedad.
    expect((await api.post(`/advertiser/properties/${id}/media/direct-upload`).set(auth).send({ fileName: 'x.png', mimeType: 'image/png', size: 1 })).status).toBe(400);
    const other = await verifiedAdvertiser(t, admin, 'starter');
    expect((await api.post(`/advertiser/properties/${id}/media/direct-upload`).set(bearer(other.accessToken)).send({ fileName: 'tour.mp4', mimeType: 'video/mp4', size: 1000 })).status).toBe(404);
    expect((await api.post(`/advertiser/properties/${id}/media/direct-upload/complete`).set(auth).send({ uploadToken: 'falso.falso.falso' })).status).toBe(400);
  });

  it('planes: precio anual solo en mensuales y orden de presentación', async () => {
    const api = client(t);
    const adminAuth = bearer(admin.accessToken);
    const initial = (await expectStatus(api.get('/plans'), 200)).body as Array<{ id: string; yearlyPriceCHF: number | null; sortOrder: number }>;
    expect(initial.map((plan) => plan.id)).toEqual(['private', 'starter', 'business', 'enterprise']);
    expect(initial.every((plan) => plan.yearlyPriceCHF === null && typeof plan.sortOrder === 'number')).toBe(true);

    expect((await expectStatus(api.patch('/admin/plans/business').set(adminAuth).send({ yearlyPriceCHF: 2990 }), 200)).body.yearlyPriceCHF).toBe(2990);
    // En un plan de pago único no existe la facturación anual.
    expect((await expectStatus(api.patch('/admin/plans/private').set(adminAuth).send({ yearlyPriceCHF: 500 }), 200)).body.yearlyPriceCHF).toBeNull();
    expect((await api.patch('/admin/plans/business').set(adminAuth).send({ yearlyPriceCHF: -1 })).status).toBe(400);

    await expectStatus(api.patch('/admin/plans/enterprise').set(adminAuth).send({ sortOrder: 0 }), 200);
    expect(((await api.get('/plans')).body as Array<{ id: string }>)[0].id).toBe('enterprise');

    const reset = (await expectStatus(api.post('/admin/plans/reset').set(adminAuth), 201)).body as Array<{ id: string; yearlyPriceCHF: number | null }>;
    expect(reset.map((plan) => plan.id)).toEqual(['private', 'starter', 'business', 'enterprise']);
    expect(reset.every((plan) => plan.yearlyPriceCHF === null)).toBe(true);
  });

  it('un anuncio rechazado vuelve al anunciante con la nota y puede corregirse', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const auth = bearer(advertiser.accessToken);
    const id = await listingInReview(t, advertiser);

    const rejected = await expectStatus(api.post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'reject', note: 'Las fotos no corresponden al inmueble.' }), [200, 201]);
    expect(rejected.body.status).toBe('rejected');

    const own = await expectStatus(api.get(`/advertiser/properties/${id}`).set(auth), 200);
    expect(own.body.rejectionReason).toBe('Las fotos no corresponden al inmueble.');
    await expectStatus(api.put(`/advertiser/properties/${id}`).set(auth).send(completeListing({ title: 'Casa corregida' })), 200);
    await expectStatus(api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'draft' }), 200);
    await expectStatus(api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'in_review' }), 200);
  });

  it('favoritos: solo de anuncios publicados', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const { id } = await publishedListing(t, advertiser, admin, { title: 'Loft industrial en Basilea', propertyType: 'loft', operation: 'rent', salePrice: null, rentPrice: 3_200, address: { street: 'Hafenstrasse 3', postalCode: '4057', city: 'Basilea', location: { latitude: 47.57, longitude: 7.59 } } });
    const hidden = await listingInReview(t, advertiser);
    const buyer = await register(t);
    const auth = bearer(buyer.accessToken);

    await expectStatus(api.put(`/me/favorites/${id}`).set(auth), [200, 204]);
    expect((await api.put(`/me/favorites/${hidden}`).set(auth)).status).toBe(404);
    const favorites = await expectStatus(api.get('/me/favorites').set(auth), 200);
    expect(JSON.stringify(favorites.body)).toContain(id);
    expect(favorites.headers['cache-control']).toMatch(/no-store/);
    await expectStatus(api.delete(`/me/favorites/${id}`).set(auth), [200, 204]);
  });
});
