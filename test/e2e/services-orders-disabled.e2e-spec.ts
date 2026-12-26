import { bearer, client, errorCode, errorReason, type Session } from './support/api';
import { adminSession, expectStatus, verifiedAdvertiser } from './support/flows';
import type { TestApp } from './support/test-app';

/** Configuración con la que se publica: sin proveedor de pagos. */
describe('Servicios sin proveedor de pagos (e2e)', () => {
  let t: TestApp;
  let admin: Session;

  beforeAll(async () => {
    // La configuración se lee al importar la aplicación.
    process.env.PAYMENT_DRIVER = 'none';
    const support = await import('./support/test-app');
    t = await support.createTestApp();
    await support.resetDatabase(t.prisma);
    admin = await adminSession(t, await support.createAdmin(t.prisma));
  });
  afterAll(() => t.close());

  it('muestra los servicios, pero no deja comprar ni acepta avisos de pago', async () => {
    const api = client(t);
    await expectStatus(
      api.post('/admin/services').set(bearer(admin.accessToken)).send({
        id: 'extra', kind: 'extra_listing', content: { es: { name: 'Extra', description: '' } }, priceCHF: 10, durationDays: 30, active: true,
      }),
      201,
    );
    expect((await expectStatus(api.get('/services'), 200)).body).toMatchObject({ checkoutEnabled: false, items: [{ id: 'extra' }] });
    expect((await expectStatus(api.get('/admin/services').set(bearer(admin.accessToken)), 200)).body).toMatchObject({ checkoutEnabled: false, provider: 'none', items: [{ id: 'extra' }] });
    const advertiser = await verifiedAdvertiser(t, admin);
    const auth = bearer(advertiser.accessToken);
    expect((await expectStatus(api.get('/me/services').set(auth), 200)).body).toMatchObject({ checkoutEnabled: false, items: [{ eligible: true }] });

    const order = await api.post('/me/orders').set(auth).send({ serviceId: 'extra', expectedPriceCHF: 10 });
    expect([order.status, errorCode(order)]).toEqual([409, 'checkout_disabled']);
    expect(await t.prisma.order.count()).toBe(0);

    const webhook = await api.raw.post('/api/v1/payments/webhook').send({ type: 'paid' });
    expect([webhook.status, errorReason(webhook)]).toEqual([404, 'payments_disabled']);
    expect((await api.raw.get('/api/v1/payments/fake/checkout/6f1c1b0e-9f3b-4b0e-8f3e-0d8b7a1c2d3e')).status).toBe(404);
  });
});
