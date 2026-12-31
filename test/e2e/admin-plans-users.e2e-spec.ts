import { bearer, client, errorCode, errorReason, login, refreshCookieHeader, register, type Session } from './support/api';
import { adminSession, expectStatus, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const content = {
  es: { name: 'Premium Plus', description: 'Para agencias grandes.', features: ['200 anuncios', 'Soporte prioritario'] },
  'de-CH': { name: 'Premium Plus', description: 'Für grosse Agenturen.', features: ['200 Inserate', 'Prioritäts-Support'] },
  it: { name: 'Premium Plus', description: 'Per grandi agenzie.', features: ['200 annunci', 'Assistenza prioritaria'] },
};

describe('Admin: CRUD de planes y gestión de usuarios (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let adminId: string;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    const credentials = await createAdmin(t.prisma);
    adminId = credentials.id;
    admin = await adminSession(t, credentials);
  });
  afterAll(() => t.close());

  describe('planes', () => {
    it('los 4 del catálogo inicial son builtIn, sin textos propios, y no se borran', async () => {
      const api = client(t);
      const plans = (await expectStatus(api.get('/plans'), 200)).body as Array<{ id: string; builtIn: boolean; content: unknown }>;
      expect(plans.map((plan) => [plan.id, plan.builtIn, plan.content])).toEqual([
        ['private', true, null], ['starter', true, null], ['business', true, null], ['enterprise', true, null],
      ]);
      const res = await api.delete('/admin/plans/starter').set(bearer(admin.accessToken));
      expect(res.status).toBe(409);
      expect(errorCode(res)).toBe('plan_builtin');
    });

    it('crear, editar textos, archivar y borrar un plan propio', async () => {
      const api = client(t);
      const auth = bearer(admin.accessToken);
      const created = await expectStatus(
        api.post('/admin/plans').set(auth).send({ id: 'premium-plus', priceCHF: 899, yearlyPriceCHF: 8990, maxActiveListings: 200, mode: 'monthly', durationDays: 30, content }),
        201,
      );
      expect(created.body).toMatchObject({
        id: 'premium-plus', builtIn: false, active: true, featured: false, durationDays: null, yearlyPriceCHF: 8990, sortOrder: 5, featureKeys: [], content,
      });
      expect((await expectStatus(api.get('/plans'), 200)).body.map((plan: { id: string }) => plan.id)).toContain('premium-plus');

      const taken = await api.post('/admin/plans').set(auth).send({ id: 'premium-plus', priceCHF: 1, maxActiveListings: 1, mode: 'monthly', content });
      expect(taken.status).toBe(409);
      expect(errorCode(taken)).toBe('plan_id_taken');
      expect((await api.post('/admin/plans').set(auth).send({ id: 'starter', priceCHF: 1, maxActiveListings: 1, mode: 'monthly', content })).status).toBe(409);

      // Validación: slug, español obligatorio, duración en planes de pago único.
      expect((await api.post('/admin/plans').set(auth).send({ id: 'Mal Id', priceCHF: 1, maxActiveListings: 1, mode: 'monthly', content })).status).toBe(400);
      expect((await api.post('/admin/plans').set(auth).send({ id: 'sin-es', priceCHF: 1, maxActiveListings: 1, mode: 'monthly', content: { en: content.es } })).status).toBe(400);
      expect((await api.post('/admin/plans').set(auth).send({ id: 'unico', priceCHF: 1, maxActiveListings: 1, mode: 'one_time', content })).status).toBe(400);
      expect((await api.post('/admin/plans').set(auth).send({ id: 'extra', priceCHF: 1, maxActiveListings: 1, mode: 'monthly', content, hack: 1 })).status).toBe(400);

      const edited = await expectStatus(api.patch('/admin/plans/premium-plus').set(auth).send({ content: { es: { ...content.es, name: 'Premium+' } } }), 200);
      expect(edited.body.content).toEqual({ es: { ...content.es, name: 'Premium+' } });
      const noContent = await api.patch('/admin/plans/premium-plus').set(auth).send({ content: null });
      expect(noContent.status).toBe(422);
      expect(errorCode(noContent)).toBe('plan_content_required');

      // Un builtIn puede tener textos propios y volver a las claves con null.
      expect((await expectStatus(api.patch('/admin/plans/business').set(auth).send({ content }), 200)).body.content).toEqual(content);
      expect((await expectStatus(api.patch('/admin/plans/business').set(auth).send({ content: null }), 200)).body.content).toBeNull();

      // Con un anunciante asignado: no se borra, se archiva.
      const advertiser = await verifiedAdvertiser(t, admin, 'starter');
      await expectStatus(api.put(`/admin/advertisers/${advertiser.userId}/plan`).set(auth).send({ planId: 'premium-plus' }), 200);
      const inUse = await api.delete('/admin/plans/premium-plus').set(auth);
      expect(inUse.status).toBe(409);
      expect(errorCode(inUse)).toBe('plan_in_use');
      expect(inUse.body.error.details.advertisers).toBe(1);
      await expectStatus(api.patch('/admin/plans/premium-plus').set(auth).send({ active: false }), 200);
      expect((await expectStatus(api.get('/plans'), 200)).body.map((plan: { id: string }) => plan.id)).not.toContain('premium-plus');

      await expectStatus(api.put(`/admin/advertisers/${advertiser.userId}/plan`).set(auth).send({ planId: 'starter' }), 200);
      await expectStatus(api.delete('/admin/plans/premium-plus').set(auth), 204);
      expect((await api.delete('/admin/plans/premium-plus').set(auth)).status).toBe(404);
    });

    it('restablecer devuelve los builtIn a sus claves y no toca los planes propios', async () => {
      const api = client(t);
      const auth = bearer(admin.accessToken);
      await expectStatus(api.post('/admin/plans').set(auth).send({ id: 'temporal', priceCHF: 10, maxActiveListings: 2, mode: 'one_time', durationDays: 30, content }), 201);
      await expectStatus(api.patch('/admin/plans/starter').set(auth).send({ content }), 200);
      const reset = (await expectStatus(api.post('/admin/plans/reset').set(auth), [200, 201])).body as Array<{ id: string; content: unknown }>;
      expect(reset.find((plan) => plan.id === 'starter')?.content).toBeNull();
      expect(reset.find((plan) => plan.id === 'temporal')?.content).toEqual(content);
    });

    it('solo un administrador gestiona planes', async () => {
      const user = await register(t);
      const res = await client(t).post('/admin/plans').set(bearer(user.accessToken)).send({ id: 'x-plan', priceCHF: 1, maxActiveListings: 1, mode: 'monthly', content });
      expect(res.status).toBe(403);
    });
  });

  describe('usuarios', () => {
    it('listado con búsqueda, rol y estado', async () => {
      const api = client(t);
      const buyer = await register(t, { name: 'Ursula Buscadora' });
      const res = await expectStatus(api.get('/admin/users?q=ursula').set(bearer(admin.accessToken)), 200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({ id: buyer.userId, role: 'USER', blockedAt: null, advertiser: null, propertiesCount: 0 });
      const admins = await expectStatus(api.get('/admin/users?role=ADMIN').set(bearer(admin.accessToken)), 200);
      expect(admins.body.items.every((user: { role: string }) => user.role === 'ADMIN')).toBe(true);
      expect((await api.get('/admin/users?status=otro').set(bearer(admin.accessToken))).status).toBe(400);
      expect((await api.get('/admin/users').set(bearer(buyer.accessToken))).status).toBe(403);
    });

    it('bloquear: cierra sesiones, impide entrar y pausa anuncios; desbloquear lo revierte', async () => {
      const api = client(t);
      const auth = bearer(admin.accessToken);
      const advertiser = await verifiedAdvertiser(t, admin, 'starter');
      const listing = await publishedListing(t, advertiser, admin);

      const blocked = await expectStatus(api.post(`/admin/users/${advertiser.userId}/block`).set(auth).send({ reason: 'Fraude reportado' }), 200);
      expect(blocked.body).toMatchObject({ blockedReason: 'Fraude reportado', propertiesCount: 1 });
      expect(blocked.body.blockedAt).toEqual(expect.any(String));

      // Sesión abierta, renovación e inicio de sesión: todo rechazado.
      expect((await api.get('/auth/me').set(bearer(advertiser.accessToken))).status).toBe(401);
      expect((await api.post('/auth/refresh').set(refreshCookieHeader(advertiser.refreshToken))).status).toBe(401);
      const relogin = await api.post('/auth/login').send({ email: advertiser.email, password: advertiser.password });
      expect(relogin.status).toBe(403);
      expect(errorReason(relogin)).toBe('account_blocked');
      // Con contraseña incorrecta no se revela el bloqueo.
      expect(errorReason(await api.post('/auth/login').send({ email: advertiser.email, password: 'otra-cosa-123' }))).toBe('invalid_credentials');

      expect((await api.get(`/properties/${listing.slug}`)).status).toBe(404);
      expect((await expectStatus(api.get('/admin/users?status=blocked').set(auth), 200)).body.items.map((user: { id: string }) => user.id)).toContain(advertiser.userId);

      const unblocked = await expectStatus(api.post(`/admin/users/${advertiser.userId}/unblock`).set(auth).send({ reason: 'Revisado' }), 200);
      expect(unblocked.body).toMatchObject({ blockedAt: null, blockedReason: null });
      const back = await login(t, advertiser);
      const own = await expectStatus(api.get(`/advertiser/properties/${listing.id}`).set(bearer(back.accessToken)), 200);
      expect(own.body).toMatchObject({ status: 'suspended', rejectionReason: null });
    });

    it('borrar: elimina la cuenta y sus anuncios; nunca sobre un administrador', async () => {
      const api = client(t);
      const auth = bearer(admin.accessToken);
      const advertiser = await verifiedAdvertiser(t, admin, 'starter');
      const listing = await publishedListing(t, advertiser, admin);

      expect((await api.delete(`/admin/users/${advertiser.userId}`).set(auth).send({})).status).toBe(400);
      await expectStatus(api.delete(`/admin/users/${advertiser.userId}`).set(auth).send({ reason: 'Solicitud del usuario por correo' }), 204);
      expect(await t.prisma.user.findUnique({ where: { id: advertiser.userId } })).toBeNull();
      expect((await api.get(`/properties/${listing.slug}`)).status).toBe(404);
      expect((await api.delete(`/admin/users/${advertiser.userId}`).set(auth).send({ reason: 'otra vez' })).status).toBe(404);

      for (const action of [
        api.post(`/admin/users/${adminId}/block`).set(auth).send({ reason: 'prueba' }),
        api.delete(`/admin/users/${adminId}`).set(auth).send({ reason: 'prueba' }),
      ]) {
        const res = await action;
        expect(res.status).toBe(403);
        expect(errorReason(res)).toBe('admin_account');
      }
    });
  });
});
