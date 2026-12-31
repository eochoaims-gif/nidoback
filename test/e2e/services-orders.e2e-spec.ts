import { randomUUID } from 'node:crypto';
import { FAKE_SIGNATURE_HEADER, type FakePaymentProvider } from '../../src/modules/payments/fake-payment.provider';
import { PaymentProvider } from '../../src/modules/payments/payment-provider';
import { OrdersScheduler } from '../../src/modules/orders/orders.scheduler';
import { PropertyExpirationScheduler } from '../../src/modules/properties/property-expiration.scheduler';
import { bearer, client, errorCode, errorReason, register, type Session } from './support/api';
import { adminSession, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const DAY_MS = 86_400_000;
const text = (name: string) => ({ es: { name, description: `${name} (descripción)` }, fr: { name: `${name} FR`, description: '' } });

describe('Servicios, pedidos y pagos (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let owner: Session;
  let provider: FakePaymentProvider;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    owner = await verifiedAdvertiser(t, admin, 'business');
    provider = t.app.get(PaymentProvider);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    t.throttler.reset();
    await t.prisma.order.deleteMany();
    await t.prisma.paymentEvent.deleteMany();
    await t.prisma.service.deleteMany();
    // Los destacados de una prueba no deben contar en la siguiente.
    await t.prisma.property.updateMany({ data: { featured: false, featuredUntil: null } });
    await t.prisma.service.createMany({
      data: [
        { id: 'featured', kind: 'featured_listing', priceCHF: 49, durationDays: 15, active: true, sortOrder: 1, content: text('Destacado') },
        { id: 'renewal', kind: 'listing_renewal', priceCHF: 39, durationDays: 30, active: true, sortOrder: 2, content: text('Ampliar') },
        { id: 'extra-listing', kind: 'extra_listing', priceCHF: 29, durationDays: 30, active: true, sortOrder: 3, content: text('Adicional') },
      ],
    });
  });

  const adminApi = (method: 'get' | 'post' | 'patch' | 'delete', path: string) => client(t)[method](`/admin${path}`).set(bearer(admin.accessToken));
  const buy = (session: Session, body: object) => client(t).post('/me/orders').set(bearer(session.accessToken)).send(body);
  const order = async (session: Session, id: string) => (await expectStatus(client(t).get(`/me/orders/${id}`).set(bearer(session.accessToken)), 200)).body;
  const buyOk = async (session: Session, body: object) => (await expectStatus(buy(session, body), 201)).body as { id: string; number: number; checkoutUrl: string };
  const property = (id: string) => t.prisma.property.findUniqueOrThrow({ where: { id } });
  const notice = (orderId: string, type: string, amountCHF: number | null, extra: object = {}) => ({
    eventId: randomUUID(), type, orderId, amountRappen: amountCHF === null ? null : amountCHF * 100, currency: 'CHF', ...extra,
  });
  /** Como el proveedor: sin sesión ni cabecera Origin, con el cuerpo firmado. */
  const send = (body: object, signature?: string) => {
    const raw = JSON.stringify(body);
    return client(t).raw.post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set(FAKE_SIGNATURE_HEADER, signature ?? provider.sign(raw)).send(raw);
  };
  const pay = (orderId: string, amountCHF: number) => expectStatus(send(notice(orderId, 'paid', amountCHF)), 204);
  const days = (date: Date | null, from = Date.now()) => Math.round((date!.getTime() - from) / DAY_MS);

  describe('catálogo de administración', () => {
    it('crea, edita, archiva y borra; al público solo llegan los activos', async () => {
      const created = await expectStatus(adminApi('post', '/services').send({ id: 'top-7', kind: 'featured_listing', content: text('Top') }), 201);
      expect(created.body).toMatchObject({ id: 'top-7', active: false, priceCHF: null, durationDays: null, requiresProperty: true, sortOrder: 4, ordersCount: 0 });
      expect((await expectStatus(client(t).get('/services'), 200)).body).toMatchObject({
        checkoutEnabled: true, items: [{ id: 'featured' }, { id: 'renewal' }, { id: 'extra-listing', requiresProperty: false }],
      });

      await expectStatus(adminApi('patch', '/services/top-7').send({ priceCHF: 20, durationDays: 7, active: true, sortOrder: 0, planIds: ['business'], advertiserKinds: ['agency'] }), 200);
      const items = (await client(t).get('/services')).body.items;
      expect(items[0]).toEqual({
        id: 'top-7', kind: 'featured_listing', priceCHF: 20, durationDays: 7, requiresProperty: true, advertiserKinds: ['agency'], planIds: ['business'], content: text('Top'), sortOrder: 0,
      });
      await expectStatus(adminApi('patch', '/services/top-7').send({ active: false }), 200);
      expect((await client(t).get('/services')).body.items).toHaveLength(3);
      await expectStatus(adminApi('delete', '/services/top-7'), 204);
      expect((await adminApi('delete', '/services/top-7')).status).toBe(404);
    });

    it('no activa un servicio sin precio o duración, ni deja uno activo sin ellos', async () => {
      const body = { id: 'nuevo', kind: 'featured_listing', content: text('Nuevo') };
      const incomplete = await adminApi('post', '/services').send({ ...body, active: true, priceCHF: 5 });
      expect([incomplete.status, errorCode(incomplete), incomplete.body.error.details.missing]).toEqual([422, 'service_incomplete', ['durationDays']]);
      const cleared = await adminApi('patch', '/services/featured').send({ priceCHF: null });
      expect([cleared.status, errorCode(cleared)]).toEqual([422, 'service_incomplete']);
      await expectStatus(adminApi('patch', '/services/featured').send({ priceCHF: null, active: false }), 200);
    });

    it('valida los datos', async () => {
      const body = { id: 'nuevo', kind: 'featured_listing', content: text('Nuevo') };
      for (const bad of [
        { id: 'Mal Id' }, { kind: 'otro' }, { content: { en: text('x').es } }, { content: null }, { content: { es: { name: '', description: '' } } },
        { priceCHF: 0 }, { priceCHF: 9.5 }, { priceCHF: 100_001 }, { durationDays: 0 }, { durationDays: 3651 }, { active: null }, { planIds: null },
        { advertiserKinds: ['otro'] }, { hack: 1 },
      ]) {
        expect([bad, (await adminApi('post', '/services').send({ ...body, ...bad })).status]).toEqual([bad, 400]);
      }
      expect((await adminApi('patch', '/services/featured').send({ kind: 'extra_listing' })).status).toBe(400);
      expect((await adminApi('patch', '/services/featured').send({ content: null })).status).toBe(400);
      expect((await adminApi('patch', '/services/nada').send({ sortOrder: 1 })).status).toBe(404);
      const taken = await adminApi('post', '/services').send({ ...body, id: 'featured' });
      expect([taken.status, errorCode(taken)]).toEqual([409, 'service_id_taken']);
      const plan = await adminApi('post', '/services').send({ ...body, planIds: ['business', 'nada'] });
      expect([plan.status, errorCode(plan), plan.body.error.details.planIds]).toEqual([422, 'unknown_plan', ['nada']]);
      const short = await adminApi('patch', '/services/renewal').send({ durationDays: 6 });
      expect([short.status, errorCode(short)]).toEqual([422, 'invalid_duration']);
      expect(await t.prisma.service.count()).toBe(3);
    });

    it('con pedidos no se borra, y cambiar la tarifa no altera lo ya pedido', async () => {
      const { id } = await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
      const used = await adminApi('delete', '/services/extra-listing');
      expect([used.status, errorCode(used), used.body.error.details.orders]).toEqual([409, 'service_in_use', 1]);
      await expectStatus(adminApi('patch', '/services/extra-listing').send({ priceCHF: 99, durationDays: 5, content: text('Otro') }), 200);
      expect(await order(owner, id)).toMatchObject({ amountCHF: 29, durationDays: 30, service: { content: text('Adicional') } });
      await pay(id, 29);
      expect(await order(owner, id)).toMatchObject({ status: 'paid', effect: { active: true } });
    });
  });

  it('cada rol solo entra en lo suyo', async () => {
    const other = await verifiedAdvertiser(t, admin, 'business');
    const buyer = await register(t);
    const { id } = await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
    const api = client(t);
    for (const path of ['/me/services', '/me/orders', '/admin/services', '/admin/orders']) expect([path, (await api.get(path)).status]).toEqual([path, 401]);
    for (const path of ['/admin/services', '/admin/orders', '/admin/orders/counts', `/admin/orders/${id}`]) {
      expect([path, (await api.get(path).set(bearer(owner.accessToken))).status]).toEqual([path, 403]);
    }
    expect((await api.post(`/admin/orders/${id}/activate`).set(bearer(owner.accessToken))).status).toBe(403);
    expect((await api.get('/me/orders').set(bearer(buyer.accessToken))).status).toBe(403);
    // Un pedido ajeno no existe para otra cuenta.
    expect((await api.get(`/me/orders/${id}`).set(bearer(other.accessToken))).status).toBe(404);
    expect((await api.post(`/me/orders/${id}/cancel`).set(bearer(other.accessToken))).status).toBe(404);
    expect((await api.get('/me/orders').set(bearer(other.accessToken))).body).toMatchObject({ total: 0, items: [] });
  });

  describe('compra', () => {
    it('destaca el anuncio al confirmarse el pago, no antes, y suma los días de otra compra', async () => {
      const { id: propertyId, slug } = await publishedListing(t, owner, admin, { title: 'Ático para destacar' });
      const first = await buyOk(owner, { serviceId: 'featured', propertyId, expectedPriceCHF: 49 });
      expect(first).toMatchObject({
        status: 'pending', amountCHF: 49, durationDays: 15, property: { id: propertyId, title: 'Ático para destacar' }, effect: null, activationPending: false, paidAt: null,
      });
      expect(first.checkoutUrl).toContain(first.id);
      expect((await property(propertyId)).featured).toBe(false);

      await pay(first.id, 49);
      const paid = await order(owner, first.id);
      expect(paid).toMatchObject({ status: 'paid', checkoutUrl: null, expiresAt: null, activationPending: false, effect: { active: true } });
      const own = (await expectStatus(client(t).get(`/advertiser/properties/${propertyId}`).set(bearer(owner.accessToken)), 200)).body;
      expect(own).toMatchObject({ featured: true, featuredUntil: paid.effect.endsAt });
      expect(days((await property(propertyId)).featuredUntil)).toBe(15);
      expect((await client(t).get(`/properties?featured=true&pageSize=50`)).body.items.map((item: { slug: string }) => item.slug)).toContain(slug);

      const second = await buyOk(owner, { serviceId: 'featured', propertyId, expectedPriceCHF: 49 });
      expect(second.id).not.toBe(first.id);
      await pay(second.id, 49);
      expect(days((await property(propertyId)).featuredUntil)).toBe(30);
      expect((await order(owner, second.id)).effect).toMatchObject({ startsAt: paid.effect.endsAt, active: false });

      // Al terminar deja de destacarse, con autor «sistema» en el historial.
      const scheduler = t.app.get(OrdersScheduler);
      expect(await scheduler.run(new Date(Date.now() + 29 * DAY_MS))).toMatchObject({ unfeatured: 0 });
      expect(await scheduler.run(new Date(Date.now() + 31 * DAY_MS))).toMatchObject({ unfeatured: 1 });
      expect(await property(propertyId)).toMatchObject({ featured: false, featuredUntil: null, status: 'published' });
      const history = await t.prisma.propertyStatusHistory.findMany({ where: { propertyId, action: { in: ['featured', 'unfeatured'] } }, orderBy: { createdAt: 'asc' } });
      expect(history.map(({ action, actorId }) => [action, actorId])).toEqual([['featured', null], ['unfeatured', null]]);
    });

    it('dos cobros simultáneos para el mismo anuncio suman sus días', async () => {
      const { id: propertyId } = await publishedListing(t, owner, admin);
      await expectStatus(adminApi('post', '/services').send({ id: 'featured-5', kind: 'featured_listing', content: text('Cinco'), priceCHF: 10, durationDays: 5, active: true }), 201);
      const a = await buyOk(owner, { serviceId: 'featured', propertyId, expectedPriceCHF: 49 });
      const b = await buyOk(owner, { serviceId: 'featured-5', propertyId, expectedPriceCHF: 10 });
      await Promise.all([pay(a.id, 49), pay(b.id, 10)]);
      expect(days((await property(propertyId)).featuredUntil)).toBe(20);
    });

    it('la renovación alarga el vencimiento y se vuelve a avisar', async () => {
      const seller = await verifiedAdvertiser(t, admin, 'private');
      const { id: propertyId } = await publishedListing(t, seller, admin);
      const expiresAt = new Date(Date.now() + 3 * DAY_MS);
      await t.prisma.property.update({ where: { id: propertyId }, data: { expiresAt } });
      const scheduler = t.app.get(PropertyExpirationScheduler);
      expect(await scheduler.run()).toMatchObject({ warned: 1 });

      const { id } = await buyOk(seller, { serviceId: 'renewal', propertyId, expectedPriceCHF: 39 });
      await pay(id, 39);
      const renewed = (await property(propertyId)).expiresAt!;
      expect(renewed.getTime()).toBe(expiresAt.getTime() + 30 * DAY_MS);
      expect(await t.prisma.propertyStatusHistory.count({ where: { propertyId, action: 'renewed', actorId: null } })).toBe(1);

      expect(await scheduler.run(new Date(expiresAt.getTime() + DAY_MS))).toEqual({ expired: 0, warned: 0 });
      expect(await scheduler.run(new Date(renewed.getTime() - 2 * DAY_MS))).toMatchObject({ warned: 1 });
      expect(await scheduler.run(new Date(renewed.getTime() - DAY_MS))).toMatchObject({ warned: 0 });
    });

    it('la plaza adicional amplía el cupo mientras dura y se pierde con el reembolso', async () => {
      const seller = await verifiedAdvertiser(t, admin, 'private');
      const auth = bearer(seller.accessToken);
      const quota = async () => (await expectStatus(client(t).get('/me/advertiser/quota').set(auth), 200)).body;
      await publishedListing(t, seller, admin);
      expect(await quota()).toMatchObject({ limit: 1, used: 1, remaining: 0 });

      const { id } = await buyOk(seller, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
      expect(await quota()).toMatchObject({ limit: 1, remaining: 0 });
      await pay(id, 29);
      expect(await quota()).toMatchObject({ planId: 'private', limit: 2, used: 1, remaining: 1 });
      expect((await client(t).get('/advertiser/properties/summary').set(auth)).body.quota).toMatchObject({ limit: 2, used: 1, remaining: 1 });
      await listingInReview(t, seller);
      expect(await quota()).toMatchObject({ limit: 2, used: 2, remaining: 0 });
      // Puede volver a elegir un plan de una sola plaza: conserva la comprada.
      await expectStatus(client(t).put('/me/advertiser/plan').set(auth).send({ planId: 'private' }), 200);

      await expectStatus(send(notice(id, 'refunded', 29)), 204);
      expect(await order(seller, id)).toMatchObject({ status: 'refunded', effect: { active: false } });
      expect(await quota()).toMatchObject({ limit: 1, used: 2, remaining: 0 });

      const again = await buyOk(seller, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
      await pay(again.id, 29);
      await t.prisma.order.update({ where: { id: again.id }, data: { effectEndsAt: new Date(Date.now() - 1) } });
      expect(await quota()).toMatchObject({ limit: 1 });
    });

    it('explica por qué no se puede comprar, igual en la lista y al pedir', async () => {
      const auth = bearer(owner.accessToken);
      const review = await listingInReview(t, owner);
      const { id: forever } = await publishedListing(t, owner, admin); // Plan mensual: no caduca.
      await expectStatus(adminApi('patch', `/properties/${forever}/highlight`).send({ featured: true }), 200);
      const mine = async (propertyId: string) =>
        Object.fromEntries((await expectStatus(client(t).get(`/me/services?propertyIds=${propertyId}`).set(auth), 200)).body.properties[0].services.map((item: { id: string; reason: string }) => [item.id, item.reason]));
      expect(await mine(review)).toEqual({ featured: 'property_not_published', renewal: 'property_not_published', 'extra-listing': null });
      // Varios a la vez, sin los que no son suyos o no existen.
      const { id: foreign } = await publishedListing(t, await verifiedAdvertiser(t, admin, 'business'), admin);
      const many = (await expectStatus(client(t).get(`/me/services?propertyIds=${[review, forever, foreign, 'nada'].join(',')}`).set(auth), 200)).body;
      expect(many.properties.map((item: { id: string }) => item.id).sort()).toEqual([review, forever].sort());
      expect(many.items.every((item: { eligible: boolean }) => item.eligible)).toBe(true);
      const tooMany = Array.from({ length: 51 }, (_, i) => `n${i}`).join(',');
      expect((await client(t).get(`/me/services?propertyIds=${tooMany}`).set(auth)).status).toBe(400);
      expect(await mine(forever)).toEqual({ featured: 'already_featured', renewal: 'property_without_expiry', 'extra-listing': null });

      const attempt = async (body: object, session = owner) => {
        const res = await buy(session, body);
        return [res.status, errorReason(res)];
      };
      const featured = { serviceId: 'featured', expectedPriceCHF: 49 };
      expect(await attempt({ ...featured, propertyId: review })).toEqual([422, 'property_not_published']);
      expect(await attempt({ ...featured, propertyId: forever })).toEqual([422, 'already_featured']);
      expect(await attempt({ serviceId: 'renewal', expectedPriceCHF: 39, propertyId: forever })).toEqual([422, 'property_without_expiry']);
      expect(await attempt(featured)).toEqual([422, 'property_required']);
      expect(await attempt({ serviceId: 'extra-listing', expectedPriceCHF: 29, propertyId: forever })).toEqual([422, 'property_not_allowed']);
      expect(await attempt({ serviceId: 'nada', expectedPriceCHF: 1 })).toEqual([404, 'service_not_found']);
      await expectStatus(adminApi('patch', '/services/extra-listing').send({ active: false }), 200);
      expect(await attempt({ serviceId: 'extra-listing', expectedPriceCHF: 29 })).toEqual([404, 'service_not_found']);
      const other = await verifiedAdvertiser(t, admin, 'business');
      expect(await attempt({ ...featured, propertyId: forever }, other)).toEqual([404, 'property_not_found']);
      const unverified = await register(t, { intent: 'publicar' });
      await expectStatus(adminApi('patch', '/services/extra-listing').send({ active: true }), 200);
      expect(await attempt({ serviceId: 'extra-listing', expectedPriceCHF: 29 }, unverified)).toEqual([403, 'verification_required']);
      expect(await t.prisma.order.count()).toBe(0);
    });

    it('el precio lo pone el servidor: si no coincide con el que vio, no crea el pedido', async () => {
      const cheap = await buy(owner, { serviceId: 'extra-listing', expectedPriceCHF: 1 });
      expect([cheap.status, errorCode(cheap), cheap.body.error.details.priceCHF]).toEqual([409, 'price_changed', 29]);
      expect((await buy(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29, amountCHF: 1 })).status).toBe(400);
      expect((await buy(owner, { serviceId: 'extra-listing' })).status).toBe(400);
      expect(await t.prisma.order.count()).toBe(0);
    });

    it('un doble clic no crea dos pedidos, y una tarifa nueva sustituye al pendiente', async () => {
      const body = { serviceId: 'extra-listing', expectedPriceCHF: 29 };
      const results = await Promise.all(Array.from({ length: 4 }, () => buy(owner, body)));
      expect(results.every((res) => res.status === 201 || errorCode(res) === 'order_in_progress')).toBe(true);
      const ids = new Set(results.filter((res) => res.status === 201).map((res) => res.body.id));
      expect(ids.size).toBe(1);
      expect(await t.prisma.order.count()).toBe(1);
      const again = await buyOk(owner, body);
      expect(ids.has(again.id)).toBe(true);

      await expectStatus(adminApi('patch', '/services/extra-listing').send({ priceCHF: 35 }), 200);
      const updated = await buyOk(owner, { ...body, expectedPriceCHF: 35 });
      expect(updated.id).not.toBe(again.id);
      expect(await order(owner, again.id)).toMatchObject({ status: 'cancelled', checkoutUrl: null });
    });

    it('si el proveedor falla, el pedido queda como fallido y se puede repetir', async () => {
      const spy = jest.spyOn(provider, 'createCheckout').mockRejectedValueOnce(new Error('sin conexión'));
      const failed = await buy(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
      spy.mockRestore();
      expect([failed.status, errorCode(failed)]).toEqual([502, 'payment_provider_error']);
      expect(JSON.stringify(failed.body)).not.toContain('sin conexión');
      const [{ status }] = (await client(t).get('/me/orders').set(bearer(owner.accessToken))).body.items;
      expect(status).toBe('failed');
      await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
    });

    it('cancela a petición o al vencer el plazo, una sola vez', async () => {
      const body = { serviceId: 'extra-listing', expectedPriceCHF: 29 };
      const cancel = (id: string) => client(t).post(`/me/orders/${id}/cancel`).set(bearer(owner.accessToken));
      const first = await buyOk(owner, body);
      expect((await expectStatus(cancel(first.id), 200)).body.status).toBe('cancelled');
      const repeated = await cancel(first.id);
      expect([repeated.status, errorCode(repeated)]).toEqual([409, 'order_not_pending']);

      const second = await buyOk(owner, body);
      const scheduler = t.app.get(OrdersScheduler);
      expect(await scheduler.run(new Date(Date.now() + 59 * 60_000))).toMatchObject({ cancelled: 0 });
      // Vencido, aunque la tarea no lo haya marcado: ya no se ofrece la página de pago.
      await t.prisma.order.update({ where: { id: second.id }, data: { expiresAt: new Date(Date.now() - 1) } });
      expect(await order(owner, second.id)).toMatchObject({ status: 'pending', checkoutUrl: null });
      expect(await scheduler.run(new Date(Date.now() + 61 * 60_000))).toMatchObject({ cancelled: 1 });
      expect((await order(owner, second.id)).status).toBe('cancelled');
      const list = (await client(t).get('/me/orders?status=cancelled&pageSize=1').set(bearer(owner.accessToken))).body;
      expect(list).toMatchObject({ total: 2, totalPages: 2, items: [{ id: second.id }] });
      expect((await client(t).get('/me/orders?status=otro').set(bearer(owner.accessToken))).status).toBe(400);
    });
  });

  describe('avisos del proveedor', () => {
    it('rechaza los que no llevan una firma válida', async () => {
      const { id } = await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
      const body = notice(id, 'paid', 29);
      for (const signature of ['', 'x', provider.sign('otro cuerpo')]) {
        const res = await send(body, signature);
        expect([res.status, errorCode(res)]).toEqual([400, 'invalid_signature']);
      }
      expect((await order(owner, id)).status).toBe('pending');
      expect(await t.prisma.paymentEvent.count()).toBe(0);
    });

    it('aplica una sola vez un aviso repetido, también si llegan a la vez', async () => {
      const { id: propertyId } = await publishedListing(t, owner, admin);
      const { id } = await buyOk(owner, { serviceId: 'featured', propertyId, expectedPriceCHF: 49 });
      const body = notice(id, 'paid', 49);
      await Promise.all(Array.from({ length: 4 }, () => expectStatus(send(body), 204)));
      // El mismo cobro anunciado con otro identificador.
      await pay(id, 49);
      expect(days((await property(propertyId)).featuredUntil)).toBe(15);
      expect((await expectStatus(adminApi('get', `/orders/${id}`), 200)).body.events).toMatchObject([
        { type: 'paid', result: 'applied', repeats: 3, amountCHF: 49 }, { type: 'paid', result: 'ignored', repeats: 0 },
      ]);
    });

    it('no activa nada si el importe o la moneda no coinciden, y avisa a administración', async () => {
      for (const extra of [{ amountRappen: 100 }, { amountRappen: null }, { currency: 'EUR' }]) {
        const { id } = await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
        await expectStatus(send(notice(id, 'paid', 29, extra)), 204);
        expect(await order(owner, id)).toMatchObject({ status: 'pending', effect: null });
        expect((await adminApi('get', `/orders/${id}`)).body.issue).toBe('amount_mismatch');
        expect((await adminApi('post', `/orders/${id}/activate`)).status).toBe(409);
        await t.prisma.order.deleteMany();
      }
    });

    it('un cobro que llega tras cancelar o fallar se aplica; un fallo tras cobrar, no', async () => {
      for (const previous of ['cancelled', 'failed']) {
        const { id } = await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
        await expectStatus(send(notice(id, previous, null)), 204);
        expect((await order(owner, id)).status).toBe(previous);
        await pay(id, 29);
        await expectStatus(send(notice(id, previous, null)), 204);
        expect(await order(owner, id)).toMatchObject({ status: 'paid', effect: { active: true } });
      }
    });

    it('un reembolso no se deshace con un cobro repetido, y sin cobro previo no cambia nada', async () => {
      const { id } = await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
      await expectStatus(send(notice(id, 'refunded', 29)), 204);
      expect((await order(owner, id)).status).toBe('pending');
      await pay(id, 29);
      await expectStatus(send(notice(id, 'refunded', 29)), 204);
      await pay(id, 29);
      expect((await order(owner, id)).status).toBe('refunded');
    });

    it('un aviso de un pedido desconocido se acepta sin efecto y queda anotado', async () => {
      const unknown = notice(randomUUID(), 'paid', 29);
      await expectStatus(send(unknown), 204);
      await expectStatus(send(unknown), 204);
      // Un identificador que no es un UUID, y larguísimo.
      await expectStatus(send(notice('x'.repeat(500), 'failed', null)), 204);
      const { items } = (await expectStatus(adminApi('get', '/payments/events?result=unmatched'), 200)).body;
      expect(items).toMatchObject([
        { type: 'failed', amountCHF: null, order: null, reportedOrderId: 'x'.repeat(100) },
        { type: 'paid', result: 'unmatched', provider: 'fake', providerReference: null, order: null, reportedOrderId: unknown.orderId, repeats: 1, amountCHF: 29 },
      ]);
      expect(await t.prisma.order.count()).toBe(0);
    });

    it('administración ve todos los avisos auténticos, con filtros y páginas', async () => {
      const { id, number } = await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
      await expectStatus(send(notice(id, 'paid', null, { amountRappen: 2950 })), 204);
      await pay(id, 29);
      await expectStatus(send(notice(id, 'failed', null)), 204);
      expect((await send(notice(id, 'refunded', 29), 'falsa')).status).toBe(400);
      const events = async (query: string) => (await expectStatus(adminApi('get', `/payments/events?${query}`), 200)).body;

      const all = await events('');
      expect(all).toMatchObject({
        total: 3, page: 1,
        items: [
          { type: 'failed', result: 'ignored' },
          { type: 'paid', result: 'applied', amountCHF: 29, order: { id, number }, providerReference: `fake_${id}`, reportedOrderId: null },
          { type: 'paid', result: 'mismatch', amountCHF: 29.5 },
        ],
      });
      expect(await events('pageSize=2&page=2')).toMatchObject({ total: 3, totalPages: 2, items: [{ result: 'mismatch' }] });
      expect((await events('type=paid&result=applied,ignored')).total).toBe(1);
      expect((await events(`orderId=${id}`)).total).toBe(3);
      expect((await events(`orderId=${randomUUID()}`)).total).toBe(0);
      expect((await events('from=2020-01-01&to=2020-12-31')).total).toBe(0);
      for (const bad of ['type=otro', 'result=error', 'orderId=x', 'to=ayer', 'page=0']) {
        expect([bad, (await adminApi('get', `/payments/events?${bad}`)).status]).toEqual([bad, 400]);
      }
      expect((await client(t).get('/admin/payments/events')).status).toBe(401);
      expect((await client(t).get('/admin/payments/events').set(bearer(owner.accessToken))).status).toBe(403);
    });

    it('si el anuncio ya no se puede destacar, conserva el cobro y administración lo reintenta', async () => {
      const { id: propertyId } = await publishedListing(t, owner, admin, { title: 'Casa retirada' });
      const { id, number } = await buyOk(owner, { serviceId: 'featured', propertyId, expectedPriceCHF: 49 });
      await t.prisma.property.update({ where: { id: propertyId }, data: { status: 'draft' } });
      await pay(id, 49);
      expect(await order(owner, id)).toMatchObject({ status: 'paid', effect: null, activationPending: true });

      const list = (await expectStatus(adminApi('get', `/orders?needsAttention=true&q=${number}`), 200)).body;
      expect(list).toMatchObject({ total: 1, items: [{ id, issue: 'property_not_published', buyer: { id: owner.userId, email: owner.email }, provider: 'fake' }] });
      expect((await expectStatus(adminApi('post', `/orders/${id}/activate`), 200)).body).toMatchObject({ issue: 'property_not_published', effect: null });

      await t.prisma.property.update({ where: { id: propertyId }, data: { status: 'published' } });
      const results = await Promise.all([1, 2].map(() => adminApi('post', `/orders/${id}/activate`)));
      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(days((await property(propertyId)).featuredUntil)).toBe(15);
      expect((await adminApi('get', '/orders?needsAttention=true')).body.total).toBe(0);
    });
  });

  it('conserva el pedido sin datos personales si se borran el anuncio y la cuenta', async () => {
    const seller = await verifiedAdvertiser(t, admin, 'business');
    const auth = bearer(seller.accessToken);
    const { id: propertyId } = await publishedListing(t, seller, admin, { title: 'Casa borrada' });
    const { id } = await buyOk(seller, { serviceId: 'featured', propertyId, expectedPriceCHF: 49 });
    const exported = (await expectStatus(client(t).get('/users/me/export').set(auth), 200)).body;
    expect(exported.orders).toMatchObject([{ serviceId: 'featured', amountCHF: 49, status: 'pending' }]);

    await expectStatus(client(t).delete(`/advertiser/properties/${propertyId}`).set(auth), [200, 204]);
    expect((await order(seller, id)).property).toEqual({ id: null, title: 'Casa borrada' });
    await pay(id, 49);
    expect((await adminApi('get', `/orders/${id}`)).body.issue).toBe('property_deleted');

    const extra = await buyOk(seller, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
    await t.prisma.user.delete({ where: { id: seller.userId } });
    await pay(extra.id, 29);
    const detail = (await expectStatus(adminApi('get', `/orders/${extra.id}`), 200)).body;
    expect(detail).toMatchObject({ status: 'paid', issue: 'buyer_deleted', buyer: null });
    expect(JSON.stringify(detail)).not.toContain(seller.email);
  });

  it('administración busca y filtra los pedidos', async () => {
    const { id: propertyId } = await publishedListing(t, owner, admin, { title: 'Chalet Über 100%' });
    const a = await buyOk(owner, { serviceId: 'featured', propertyId, expectedPriceCHF: 49 });
    const b = await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
    const ids = async (query: string) => (await expectStatus(adminApi('get', `/orders?${query}`), 200)).body.items.map((item: { id: string }) => item.id);
    expect(await ids('')).toEqual([b.id, a.id]);
    expect(await ids(`q=${encodeURIComponent('chalet üb')}`)).toEqual([a.id]);
    expect(await ids(`q=${encodeURIComponent(owner.email.toUpperCase())}`)).toEqual([b.id, a.id]);
    expect(await ids(`q=99999999999999999999`)).toEqual([]);
    expect(await ids('kind=extra_listing&status=pending,paid')).toEqual([b.id]);
    expect(await ids('serviceId=featured')).toEqual([a.id]);
    expect(await ids(`buyerId=${owner.userId}&propertyId=${propertyId}`)).toEqual([a.id]);
    expect(await ids(`buyerId=${admin.userId}`)).toEqual([]);
    expect(await ids('sortBy=amountCHF')).toEqual([a.id, b.id]);
    expect(await ids('sortBy=createdAt&sortOrder=asc')).toEqual([a.id, b.id]);
    await pay(a.id, 49);
    await expectStatus(send(notice(b.id, 'paid', 1)), 204);
    // Los no pagados van al final en los dos sentidos.
    expect(await ids('sortBy=paidAt')).toEqual([a.id, b.id]);
    expect(await ids('sortBy=paidAt&sortOrder=asc')).toEqual([a.id, b.id]);
    expect((await expectStatus(adminApi('get', '/orders/counts'), 200)).body).toEqual({
      byStatus: { pending: 1, paid: 1, failed: 0, cancelled: 0, refunded: 0 }, needsAttention: 1,
    });
    expect(await ids('to=2020-01-01')).toEqual([]);
    expect(await ids('from=2020-01-01&needsAttention=false')).toEqual([a.id]);
    for (const bad of ['kind=otro', 'sortBy=buyer', 'buyerId=x', 'needsAttention=quizas', 'from=ayer', 'pageSize=101']) expect([bad, (await adminApi('get', `/orders?${bad}`)).status]).toEqual([bad, 400]);
    expect((await adminApi('get', '/orders/no-es-un-id')).status).toBe(400);
    expect((await adminApi('get', `/orders/${randomUUID()}`)).status).toBe(404);
  });

  it('el destacado puesto a mano no caduca; quitarlo a mano anula el comprado', async () => {
    const { id: propertyId } = await publishedListing(t, owner, admin);
    const highlight = (body: object) => expectStatus(adminApi('patch', `/properties/${propertyId}/highlight`).send(body), 200);
    const { id } = await buyOk(owner, { serviceId: 'featured', propertyId, expectedPriceCHF: 49 });
    await pay(id, 49);
    // Guardar solo el distintivo, o el destacado sin cambios, conserva la fecha de fin.
    await highlight({ badge: 'Selección' });
    expect((await highlight({ featured: true })).body.featuredUntil).not.toBeNull();
    expect((await highlight({ featured: false })).body).toMatchObject({ featured: false, featuredUntil: null });
    await highlight({ featured: true });
    expect(await t.app.get(OrdersScheduler).run(new Date(Date.now() + 400 * DAY_MS))).toMatchObject({ unfeatured: 0 });
    expect(await property(propertyId)).toMatchObject({ featured: true, featuredUntil: null });
  });

  it('la página de pago simulada confirma y vuelve a la web en el idioma del usuario', async () => {
    await t.prisma.user.update({ where: { id: owner.userId }, data: { language: 'de_CH' } });
    const { id } = await buyOk(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29 });
    const french = await buyOk(owner, { serviceId: 'featured', expectedPriceCHF: 49, locale: 'fr', propertyId: (await publishedListing(t, owner, admin)).id });
    expect((await expectStatus(client(t).raw.get(`/api/v1/payments/fake/checkout/${french.id}?result=failed`), 302)).headers.location).toBe(
      `http://localhost:3000/fr/dashboard/compras?order=${french.id}`,
    );
    expect((await order(owner, french.id)).status).toBe('failed');
    expect((await buy(owner, { serviceId: 'extra-listing', expectedPriceCHF: 29, locale: 'rm' })).status).toBe(400);
    const italian = await buyOk(owner, { serviceId: 'featured', expectedPriceCHF: 49, locale: 'it', propertyId: (await publishedListing(t, owner, admin)).id });
    expect((await expectStatus(client(t).raw.get(`/api/v1/payments/fake/checkout/${italian.id}?result=failed`), 302)).headers.location).toBe(
      `http://localhost:3000/it/dashboard/compras?order=${italian.id}`,
    );
    const checkout = (result: string) => client(t).raw.get(`/api/v1/payments/fake/checkout/${id}?result=${result}`);
    expect((await checkout('otro')).status).toBe(400);
    const res = await expectStatus(checkout('paid'), 302);
    expect(res.headers.location).toBe(`http://localhost:3000/de-CH/dashboard/compras?order=${id}`);
    expect((await order(owner, id)).status).toBe('paid');
  });
});
