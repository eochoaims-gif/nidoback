import { PropertyExpirationScheduler } from '../../src/modules/properties/property-expiration.scheduler';
import { FilesService } from '../../src/modules/storage/files.service';
import { bearer, client, errorCode, PNG_1PX, type Session } from './support/api';
import { adminSession, completeListing, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const PRICE = 1_000_000;
const CONTACT = { useAccountContact: false, name: 'Familia Keller', email: 'contacto@e2e.nido.test', phone: '+41 44 000 00 00' };

describe('Control de los anuncios después de aprobarlos (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let owner: Session;

  const asOwner = () => bearer(owner.accessToken);
  const asAdmin = () => bearer(admin.accessToken);
  const path = (id: string) => `/advertiser/properties/${id}`;
  const publish = async (overrides: Record<string, unknown> = {}) => (await publishedListing(t, owner, admin, { salePrice: PRICE, contact: CONTACT, ...overrides })).id;
  const save = async (id: string, body: object) => (await expectStatus(client(t).put(path(id)).set(asOwner()).send(body), 200)).body;
  const move = (id: string, status: string) => client(t).post(`${path(id)}/status`).set(asOwner()).send({ status });
  const mine = async (id: string) => (await expectStatus(client(t).get(path(id)).set(asOwner()), 200)).body;
  const seen = async (id: string) => (await expectStatus(client(t).get(`/admin/properties/${id}`).set(asAdmin()), 200)).body;
  const history = async (id: string) => (await expectStatus(client(t).get(`/admin/properties/${id}/history`).set(asAdmin()), 200)).body as { action: string; changes: { field: string }[] | null }[];
  const review = (id: string, decision: string, note?: string) => client(t).post(`/admin/properties/${id}/review`).set(asAdmin()).send({ decision, note });
  const setStatus = (id: string, action: string, extra: object = {}) => client(t).post(`/admin/properties/${id}/status`).set(asAdmin()).send({ action, note: 'Motivo', ...extra });
  const check = (id: string, body: object = {}) => client(t).post(`/admin/properties/${id}/check`).set(asAdmin()).send(body);
  const queue = async () => ((await expectStatus(client(t).get('/admin/properties?pendingCheck=true&pageSize=100').set(asAdmin()), 200)).body.items as { id: string }[]).map(({ id }) => id);
  const stats = async () => (await expectStatus(client(t).get('/admin/properties/stats').set(asAdmin()), 200)).body.pendingCheck as number;
  const bulk = (body: object) => client(t).post('/admin/properties/bulk').set(asAdmin()).send(body);
  const upload = (id: string) => client(t).post(`${path(id)}/media`).set(asOwner()).field('kind', 'image').attach('file', PNG_1PX, { filename: 'a.png', contentType: 'image/png' });
  const notices = (propertyId: string) => t.prisma.notification.findMany({ where: { propertyId, type: 'property_sensitive_edit' } });
  const eventually = async (assertion: () => Promise<void>) => {
    for (let attempt = 0; ; attempt++) {
      try { return await assertion(); } catch (error) { if (attempt > 40) throw error; await new Promise((resolve) => setTimeout(resolve, 50)); }
    }
  };

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    owner = await verifiedAdvertiser(t, admin, 'business');
    await t.prisma.plan.update({ where: { id: 'business' }, data: { maxActiveListings: 500 } });
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  describe('motivo visible en borrador', () => {
    it('al pedir cambios, el anunciante ve el motivo hasta que vuelve a enviarlo', async () => {
      const id = await listingInReview(t, owner);
      await expectStatus(review(id, 'request_changes', 'Falta la fachada'), 200);
      expect(await mine(id)).toMatchObject({ status: 'draft', rejectionReason: 'Falta la fachada' });
      expect((await save(id, { title: 'Casa con la fachada nueva' })).rejectionReason).toBe('Falta la fachada');
      await expectStatus(move(id, 'in_review'), 200);
      expect((await mine(id)).rejectionReason).toBeNull();
      await expectStatus(move(id, 'draft'), 200);
      expect((await mine(id)).rejectionReason).toBeNull();
    });

    it('un rechazado que vuelve a borrador lo conserva; un borrador nuevo o retirado del catálogo no tiene', async () => {
      const id = await listingInReview(t, owner);
      await expectStatus(review(id, 'reject', 'Precio erróneo'), 200);
      expect((await expectStatus(move(id, 'draft'), 200)).body.rejectionReason).toBe('Precio erróneo');

      const created = await expectStatus(client(t).post('/advertiser/properties').set(asOwner()).send(completeListing()), 201);
      expect(created.body.rejectionReason).toBeNull();
      const live = await publish();
      expect((await expectStatus(move(live, 'draft'), 200)).body.rejectionReason).toBeNull();
    });
  });

  describe('cambios sensibles', () => {
    it('un cambio de contacto deja el anuncio visible, en la cola y con un solo aviso', async () => {
      const id = await publish();
      const before = await stats();
      expect((await seen(id)).pendingCheck).toBeNull();

      const saved = await save(id, { contact: { ...CONTACT, email: 'otro@e2e.nido.test' } });
      expect(saved.status).toBe('published');
      // El anunciante no sabe que se está comprobando.
      expect(JSON.stringify(saved)).not.toMatch(/pendingCheck|approved/i);
      const first = (await seen(id)).pendingCheck;
      expect(first).toEqual({ since: expect.any(String), reasons: ['contact'] });
      expect(await queue()).toContain(id);
      expect(await stats()).toBe(before + 1);

      await save(id, { contact: { ...CONTACT, email: 'tercero@e2e.nido.test' }, salePrice: PRICE / 2 });
      expect((await seen(id)).pendingCheck).toEqual({ since: first.since, reasons: ['contact', 'price_drop'] });
      await eventually(async () => expect(await notices(id)).toHaveLength(1));
      expect(JSON.stringify(await history(id))).not.toContain('e2e.nido.test');
    });

    it('las bajadas pequeñas se suman: cuenta el último precio aprobado', async () => {
      const id = await publish();
      await save(id, { salePrice: 900_000 });
      expect((await seen(id)).pendingCheck).toBeNull();
      await save(id, { salePrice: 800_001 });
      expect((await seen(id)).pendingCheck).toBeNull();
      await save(id, { salePrice: 800_000 });
      expect((await seen(id)).pendingCheck.reasons).toEqual(['price_drop']);
      // Restaurarlo no lo saca de la cola.
      await save(id, { salePrice: PRICE });
      expect((await seen(id)).pendingCheck.reasons).toEqual(['price_drop']);
    });

    it('no marca: subir el precio, el nombre, la descripción ni guardar lo mismo', async () => {
      const id = await publish();
      await save(id, { salePrice: PRICE * 2 });
      await save(id, { contact: { ...CONTACT, name: 'Otra persona' }, title: 'Casa renovada con jardín' });
      await save(id, { contact: { ...CONTACT, name: 'Otra persona' } });
      expect((await seen(id)).pendingCheck).toBeNull();
      expect(await notices(id)).toHaveLength(0);
    });

    it('comprobar lo cierra, fija la referencia y resuelve el aviso', async () => {
      const id = await publish();
      await save(id, { salePrice: 700_000 });
      await eventually(async () => expect(await notices(id)).toHaveLength(1));
      const { updatedAt } = await seen(id);
      const res = await expectStatus(check(id, { expectedUpdatedAt: updatedAt }), 200);
      expect(res.body).toMatchObject({ status: 'published', salePrice: 700_000, pendingCheck: null });
      expect(await queue()).not.toContain(id);
      expect((await history(id))[0]).toMatchObject({ action: 'checked', fromStatus: 'published', toStatus: 'published' });
      await eventually(async () => expect((await notices(id))[0].resolvedAt).not.toBeNull());

      await save(id, { salePrice: 600_000 }); // 14 % menos que 700.000
      expect((await seen(id)).pendingCheck).toBeNull();
      await save(id, { salePrice: 560_000 }); // 20 %
      expect((await seen(id)).pendingCheck.reasons).toEqual(['price_drop']);
      // Vuelve a avisar: es un cambio nuevo.
      await eventually(async () => expect(await notices(id)).toHaveLength(2));
    });

    it('comprobar: versión antigua, nada pendiente, sin permisos y anuncio inexistente', async () => {
      const id = await publish();
      const { updatedAt } = await seen(id);
      expect(errorCode(await check(id))).toBe('nothing_to_check');
      await save(id, { salePrice: 1 });
      const stale = await check(id, { expectedUpdatedAt: updatedAt });
      expect([stale.status, errorCode(stale)]).toEqual([409, 'stale_property']);
      expect((await seen(id)).pendingCheck).not.toBeNull();
      expect((await client(t).post(`/admin/properties/${id}/check`).set(asOwner()).send({})).status).toBe(403);
      expect((await check('00000000-0000-4000-8000-000000000000')).status).toBe(404);
      expect((await check(id, { expectedUpdatedAt: 'ayer' })).status).toBe(400);
    });

    it('dos administradores comprueban a la vez: solo uno lo consigue', async () => {
      const id = await publish();
      await save(id, { salePrice: 1000 });
      const results = await Promise.all([check(id), check(id)]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
      expect((await history(id)).filter((item) => item.action === 'checked')).toHaveLength(1);
    });

    it('dos ediciones a la vez no se pisan los motivos ni avisan dos veces', async () => {
      const id = await publish();
      await Promise.all([save(id, { salePrice: 1000 }), save(id, { contact: { ...CONTACT, email: 'a@e2e.nido.test' } })]);
      expect((await seen(id)).pendingCheck.reasons).toEqual(['contact', 'price_drop']);
      await eventually(async () => expect((await notices(id)).length).toBeGreaterThan(0));
      expect(await notices(id)).toHaveLength(1);
    });

    it('pausar y reanudar no lo borra; volver a borrador lo saca de la cola y aprobarlo lo cierra', async () => {
      const id = await publish();
      await save(id, { salePrice: 500_000 });
      await expectStatus(move(id, 'paused'), 200);
      expect(await queue()).toContain(id);
      await expectStatus(move(id, 'published'), 200);
      expect(await queue()).toContain(id);
      await eventually(async () => expect(await notices(id)).toHaveLength(1));

      await expectStatus(move(id, 'draft'), 200);
      expect(await queue()).not.toContain(id);
      expect((await seen(id)).pendingCheck).toBeNull();
      await eventually(async () => expect((await notices(id))[0].resolvedAt).not.toBeNull());

      await expectStatus(move(id, 'in_review'), 200);
      await expectStatus(review(id, 'approve'), 200);
      expect((await seen(id)).pendingCheck).toBeNull();
      await save(id, { salePrice: 450_000 }); // 10 % sobre el precio recién aprobado
      expect((await seen(id)).pendingCheck).toBeNull();
    });

    it('suspender lo cierra y reactivar da por bueno el precio', async () => {
      const id = await publish();
      await save(id, { salePrice: 500_000 });
      await expectStatus(setStatus(id, 'pause'), 200);
      expect((await seen(id)).pendingCheck).toBeNull();
      expect((await expectStatus(setStatus(id, 'reactivate'), 200)).body.pendingCheck).toBeNull();
      await save(id, { salePrice: 450_000 });
      expect((await seen(id)).pendingCheck).toBeNull();
    });

    it('cambiar el teléfono de la cuenta marca solo los anuncios visibles que lo publican', async () => {
      const phone = (value: string | null) => expectStatus(client(t).patch('/users/me').set(asOwner()).send({ phone: value }), 200);
      await phone('+41 79 111 11 11');
      const linkedContact = { ...CONTACT, useAccountContact: true };
      const [linked, second, own, draft] = [await publish({ contact: linkedContact }), await publish({ contact: linkedContact }), await publish(), await publish({ contact: linkedContact })];
      await expectStatus(move(draft, 'draft'), 200);
      await save(second, { salePrice: 1000 });

      await phone('+41 79 111 11 11'); // el mismo
      await expectStatus(client(t).patch('/users/me').set(asOwner()).send({ name: 'Otro nombre' }), 200);
      expect((await seen(linked)).pendingCheck).toBeNull();

      await phone('+41 79 222 22 22');
      expect((await seen(linked)).pendingCheck.reasons).toEqual(['contact']);
      expect((await seen(second)).pendingCheck.reasons).toEqual(['contact', 'price_drop']);
      expect((await seen(own)).pendingCheck).toBeNull();
      expect((await seen(draft)).pendingCheck).toBeNull();
      expect((await history(linked))[0]).toMatchObject({ action: 'edited', changes: [{ field: 'contact' }] });
      await eventually(async () => expect(await notices(linked)).toHaveLength(1));
      expect(await notices(second)).toHaveLength(1);

      // Quitarlo también cambia lo que ve el público: pasa a verse el del anuncio.
      await expectStatus(check(linked), 200);
      await phone(null);
      expect((await seen(linked)).pendingCheck.reasons).toEqual(['contact']);
    });

    it('vencer el anuncio o suspender la cuenta también cierran el aviso', async () => {
      const seller = await verifiedAdvertiser(t, admin, 'business');
      const listing = async () => {
        const { id } = await publishedListing(t, seller, admin, { salePrice: PRICE });
        await expectStatus(client(t).patch(path(id)).set(bearer(seller.accessToken)).send({ salePrice: 1000 }), 200);
        await eventually(async () => expect(await notices(id)).toHaveLength(1));
        return id;
      };
      const expired = await listing();
      await t.prisma.property.update({ where: { id: expired }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await t.app.get(PropertyExpirationScheduler).run();
      await eventually(async () => expect((await notices(expired))[0].resolvedAt).not.toBeNull());

      const blocked = await listing();
      await expectStatus(client(t).post(`/admin/users/${seller.userId}/block`).set(asAdmin()).send({ reason: 'Fraude' }), [200, 201]);
      expect(await seen(blocked)).toMatchObject({ status: 'suspended', pendingCheck: null });
      expect(await t.prisma.property.findUniqueOrThrow({ where: { id: blocked } })).toMatchObject({ pendingCheckSince: null, pendingCheckReasons: [] });
      await eventually(async () => expect((await notices(blocked))[0].resolvedAt).not.toBeNull());
    });

    it('una copia no hereda la marca y la exportación de datos no la revela', async () => {
      const id = await publish();
      await save(id, { salePrice: 1000 });
      const copy = await expectStatus(client(t).post(`${path(id)}/duplicate`).set(asOwner()), 201);
      expect(await t.prisma.property.findUniqueOrThrow({ where: { id: copy.body.id } })).toMatchObject({
        pendingCheckSince: null, pendingCheckReasons: [], approvedSalePrice: null, editedSinceSuspension: false,
      });
      const exported = await expectStatus(client(t).get('/users/me/export').set(asOwner()), 200);
      expect(JSON.stringify(exported.body)).not.toMatch(/pendingCheck|approvedSalePrice|editedSinceSuspension/);
    });
  });

  describe('suspendido y editado', () => {
    const suspended = async () => {
      const id = await publish();
      await expectStatus(setStatus(id, 'pause'), 200);
      return id;
    };
    const cannotReactivate = async (id: string) => {
      const res = await setStatus(id, 'reactivate');
      expect([res.status, errorCode(res)]).toEqual([409, 'edited_since_suspension']);
      const property = await seen(id);
      expect(property.editedSinceSuspension).toBe(true);
      expect(property.availableTransitions).not.toContain('published');
    };

    it('sin ediciones se puede reactivar; guardar lo mismo no cuenta', async () => {
      const id = await suspended();
      await save(id, { salePrice: PRICE });
      expect(await seen(id)).toMatchObject({ editedSinceSuspension: false, availableTransitions: ['published'] });
      await expectStatus(setStatus(id, 'reactivate'), 200);
    });

    it('editado: no se reactiva y solo vuelve pasando por revisión', async () => {
      const id = await suspended();
      await save(id, { salePrice: 5, area: 90, contact: { ...CONTACT, email: 'secreto@e2e.nido.test' } });
      await cannotReactivate(id);
      const [entry] = await history(id);
      expect(entry.action).toBe('edited');
      expect(entry.changes).toEqual(expect.arrayContaining([{ field: 'salePrice', from: PRICE, to: 5 }, { field: 'contact' }, { field: 'area' }]));
      expect(JSON.stringify(entry)).not.toContain('secreto');

      await expectStatus(move(id, 'in_review'), 200);
      expect((await seen(id)).editedSinceSuspension).toBe(false);
      await expectStatus(review(id, 'approve'), 200);
      // Una suspensión nueva empieza de cero.
      await expectStatus(setStatus(id, 'pause'), 200);
      await expectStatus(setStatus(id, 'reactivate'), 200);
    });

    it('añadir, ordenar o quitar archivos también cuenta, con una sola entrada de historial y cambio de versión', async () => {
      const id = await suspended();
      const original = (await mine(id)).media[0].id as string;
      const version = async () => (await seen(id)).updatedAt as string;
      const start = await version();
      const added = (await expectStatus(upload(id), 201)).body.id as string;
      const afterAdd = await version();
      const order = await expectStatus(client(t).put(`${path(id)}/media/order`).set(asOwner()).send({ kind: 'image', mediaIds: [added, original] }), 200);
      expect(order.body.map((item: { id: string; position: number }) => [item.id, item.position])).toEqual([[added, 0], [original, 1]]);
      const afterOrder = await version();
      await expectStatus(client(t).delete(`${path(id)}/media/${added}`).set(asOwner()), 204);
      const afterRemove = await version();
      expect(new Set([start, afterAdd, afterOrder, afterRemove]).size).toBe(4);
      expect((await mine(id)).media.map((item: { id: string; position: number }) => [item.id, item.position])).toEqual([[original, 0]]);
      expect((await history(id)).filter((item) => item.changes?.some(({ field }) => field === 'media'))).toHaveLength(1);
      await cannotReactivate(id);
    });

    it('en las acciones masivas no cuenta como posible y se omite con su motivo', async () => {
      const [edited, intact] = [await suspended(), await suspended()];
      await save(edited, { title: 'Casa cambiada tras la suspensión' });
      const selection = { mode: 'ids', ids: [edited, intact] };
      const preview = await expectStatus(client(t).post('/admin/properties/bulk/preview').set(asAdmin()).send({ action: 'reactivate', selection }), 200);
      expect(preview.body).toMatchObject({ matched: 2, eligible: 1 });
      const res = await expectStatus(bulk({ action: 'reactivate', selection }), 200);
      expect(res.body).toMatchObject({ succeeded: [intact], skipped: [{ id: edited, reason: 'edited_since_suspension' }] });
    });
  });

  describe('archivos mientras cambia el estado', () => {
    const during = (change: () => Promise<unknown>) => {
      const files = t.app.get(FilesService);
      const store = files.store.bind(files);
      return jest.spyOn(files, 'store').mockImplementationOnce(async (...args) => {
        const file = await store(...args);
        await change();
        return file;
      });
    };

    it('una foto que termina de subir con el anuncio ya en revisión no entra ni deja restos', async () => {
      const created = await expectStatus(client(t).post('/advertiser/properties').set(asOwner()).send(completeListing()), 201);
      const id = created.body.id as string;
      await expectStatus(upload(id), 201);
      const files = () => t.prisma.storedFile.count({ where: { ownerId: owner.userId } });
      const before = await files();
      const spy = during(() => expectStatus(move(id, 'in_review'), 200));
      const res = await upload(id);
      spy.mockRestore();
      expect([res.status, errorCode(res)]).toEqual([409, 'stale_property']);
      expect((await mine(id)).media).toHaveLength(1);
      expect(await files()).toBe(before);
    });
  });

  describe('acciones masivas sobre lo que se vio', () => {
    it('por ids: omite los que cambiaron; sin versión no se comprueba', async () => {
      const ids = [await listingInReview(t, owner), await listingInReview(t, owner), await listingInReview(t, owner)];
      const versions = Object.fromEntries(await Promise.all(ids.slice(0, 2).map(async (id) => [id, (await seen(id)).updatedAt])));
      await expectStatus(move(ids[0], 'draft'), 200);
      await save(ids[0], { salePrice: 9 });
      await expectStatus(move(ids[0], 'in_review'), 200);

      const res = await expectStatus(bulk({ action: 'approve', selection: { mode: 'ids', ids }, versions }), 200);
      expect(res.body.succeeded.sort()).toEqual([ids[1], ids[2]].sort());
      expect(res.body.skipped).toEqual([{ id: ids[0], reason: 'stale_property' }]);
      expect((await seen(ids[0])).status).toBe('in_review');
    });

    it('por filtro: omite lo que cambió después de la vista previa', async () => {
      const [changed, intact] = [await listingInReview(t, owner, { title: 'Lote con vista previa uno' }), await listingInReview(t, owner, { title: 'Lote con vista previa dos' })];
      const selection = { mode: 'filter', filter: { q: 'Lote con vista previa', status: 'in_review' } };
      const preview = await expectStatus(client(t).post('/admin/properties/bulk/preview').set(asAdmin()).send({ action: 'approve', selection }), 200);
      expect(preview.body).toMatchObject({ matched: 2, eligible: 2, asOf: expect.any(String) });
      await expectStatus(move(changed, 'draft'), 200);
      await expectStatus(move(changed, 'in_review'), 200);
      const res = await expectStatus(bulk({ action: 'approve', selection, expectedCount: 2, asOf: preview.body.asOf }), 200);
      expect(res.body).toMatchObject({ succeeded: [intact], skipped: [{ id: changed, reason: 'stale_property' }] });
    });

    it('sin los campos nuevos funciona como antes, y valida su formato', async () => {
      const id = await listingInReview(t, owner);
      const selection = { mode: 'ids', ids: [id] };
      for (const extra of [{ versions: [] }, { versions: 'x' }, { versions: { [id]: 'ayer' } }, { versions: { [id]: 5 } }, { versions: { 'no válido': new Date().toISOString() } }, { asOf: 'ayer' }]) {
        expect((await bulk({ action: 'approve', selection, ...extra })).status).toBe(400);
      }
      expect((await expectStatus(bulk({ action: 'approve', selection }), 200)).body.succeeded).toEqual([id]);
    });

    it('la cola también sirve de filtro', async () => {
      const id = await publish();
      await save(id, { salePrice: 3 });
      const preview = await expectStatus(client(t).post('/admin/properties/bulk/preview').set(asAdmin()).send({ action: 'pause', selection: { mode: 'filter', filter: { pendingCheck: 'true' } } }), 200);
      expect(preview.body.matched).toBe(await stats());
      const rest = await expectStatus(client(t).get('/admin/properties?pendingCheck=false&pageSize=100').set(asAdmin()), 200);
      expect(rest.body.items.map((item: { id: string }) => item.id)).not.toContain(id);
      expect(rest.body.total + (await stats())).toBe(await t.prisma.property.count());
    });
  });
});
