import request from 'supertest';
import { SecurityEvents } from '../../src/common/security/security-events.service';
import { API, bearer, client, errorCode, errorReason, PNG_1PX, register, strongPassword, type Session } from './support/api';
import { adminSession, completeListing, expectStatus, listingInReview, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

/** OWASP API Security Top 10 (2023), comprobado contra la API real. */
describe('Seguridad de las rutas (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let securityLog: jest.SpyInstance;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    securityLog = jest.spyOn(t.app.get(SecurityEvents), 'record');
  });
  afterAll(() => t.close());
  beforeEach(() => {
    t.throttler.reset();
    securityLog.mockClear();
  });

  describe('Entradas extremas', () => {
    it.each([
      '/properties?q=%00', '/properties?city=%00', '/properties/%00', '/properties/%00/related',
      '/properties?page=1000001', '/properties?page=999999999999999999', '/properties?page=99999999999999999999999', '/properties?page=-1',
    ])('GET %s se rechaza sin error interno', async (path) => {
      const res = await client(t).get(path);
      expect([400, 404]).toContain(res.status);
    });

    it('la última página admitida responde vacía', async () => {
      const res = await expectStatus(client(t).get('/properties?page=1000000&pageSize=50'), 200);
      expect(res.body.items).toEqual([]);
    });

    it('un carácter nulo en el registro responde 400 y no crea la cuenta', async () => {
      const email = 'nulo@e2e.nido.test';
      const res = await client(t).post('/auth/register').send({ name: 'An\u0000a', email, password: strongPassword(), intent: 'buscar' });
      expect([res.status, errorCode(res)]).toEqual([400, 'invalid_characters']);
      expect(await t.prisma.user.count({ where: { email } })).toBe(0);
    });
  });

  describe('API1 · autorización a nivel de objeto', () => {
    it('un anunciante no ve, edita, borra ni cambia el estado de anuncios ajenos (404, no 403)', async () => {
      const api = client(t);
      const owner = await verifiedAdvertiser(t, admin, 'starter');
      const id = await listingInReview(t, owner);
      const intruder = await register(t, { name: 'Marco Rossi', intent: 'publicar', profile: 'particular' });
      const auth = bearer(intruder.accessToken);

      expect((await api.get(`/advertiser/properties/${id}`).set(auth)).status).toBe(404);
      expect((await api.put(`/advertiser/properties/${id}`).set(auth).send(completeListing())).status).toBe(404);
      expect((await api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'draft' })).status).toBe(404);
      expect((await api.post(`/advertiser/properties/${id}/media`).set(auth).field('kind', 'image').attach('file', PNG_1PX, { filename: 'x.png', contentType: 'image/png' })).status).toBe(404);
      expect((await api.delete(`/advertiser/properties/${id}`).set(auth)).status).toBe(404);
      expect((await api.get('/advertiser/properties').set(auth)).body.items).toHaveLength(0);

      // El anuncio sigue intacto.
      expect((await api.get(`/advertiser/properties/${id}`).set(bearer(owner.accessToken))).body.status).toBe('in_review');
    });

    it('los documentos de verificación solo los ven su titular y los administradores', async () => {
      const api = client(t);
      const owner = await verifiedAdvertiser(t, admin, 'starter');
      const other = await register(t, { intent: 'publicar', profile: 'particular' });

      expect((await api.get('/me/advertiser/documents/identity/file').set(bearer(owner.accessToken))).status).toBe(200);
      expect((await api.get('/me/advertiser/documents/identity/file').set(bearer(other.accessToken))).status).toBe(404);
      expect((await api.get(`/admin/advertisers/${owner.userId}/documents/identity/file`).set(bearer(other.accessToken))).status).toBe(403);
      expect((await api.get(`/admin/advertisers/${owner.userId}/documents/identity/file`).set(bearer(admin.accessToken))).status).toBe(200);
      // Los archivos privados no están bajo /media.
      const listing = await t.prisma.storedFile.findFirstOrThrow({ where: { ownerId: owner.userId, visibility: 'private' } });
      expect((await request(t.http).get(`/media/${listing.storageKey}`)).status).toBe(404);
    });
  });

  describe('API2 · autenticación', () => {
    it('bloquea la cuenta tras 5 intentos fallidos sin revelarlo, y lo registra', async () => {
      const api = client(t);
      const user = await register(t);
      for (let attempt = 0; attempt < 5; attempt++) {
        expect((await api.post('/auth/login').send({ email: user.email, password: strongPassword() })).status).toBe(401);
      }
      const locked = await api.post('/auth/login').send({ email: user.email, password: user.password });
      const unknown = await api.post('/auth/login').send({ email: 'nadie@e2e.nido.test', password: user.password });
      expect(locked.status).toBe(401);
      expect(locked.body).toEqual(unknown.body);

      const events = securityLog.mock.calls.map(([event]) => event);
      expect(securityLog.mock.calls.filter(([event, context]) => event === 'login_failed' && context?.userId === user.userId)).toHaveLength(5);
      expect(events).toContain('account_locked');
      expect(events).toContain('login_while_locked');
      expect(JSON.stringify(securityLog.mock.calls)).not.toContain(user.password);
    });

    it('rechaza tokens manipulados, firmados con otra clave o sin firma', async () => {
      const user = await register(t);
      const [header, payload] = user.accessToken.split('.');
      const elevated = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), role: 'ADMIN' })).toString('base64url');
      const unsigned = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${elevated}.`;

      for (const token of [`${header}.${elevated}.${user.accessToken.split('.')[2]}`, unsigned]) {
        expect((await client(t).get('/admin/stats').set(bearer(token))).status).toBe(401);
      }
    });

    it('limita las peticiones de inicio de sesión por IP (429)', async () => {
      const api = client(t);
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 11; attempt++) {
        statuses.push((await api.post('/auth/login').send({ email: `x${attempt}@e2e.nido.test`, password: strongPassword() })).status);
      }
      expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
      expect(statuses[10]).toBe(429);
    });
  });

  describe('API3 · asignación masiva y exposición de datos', () => {
    it('no permite elegir rol ni estado desde el cuerpo de la petición', async () => {
      const api = client(t);
      const res = await api.post('/auth/register').send({ name: 'Eva Brunner', email: 'eva@e2e.nido.test', password: strongPassword(), intent: 'buscar', role: 'ADMIN' });
      expect(res.status).toBe(400);

      const owner = await verifiedAdvertiser(t, admin, 'starter');
      const created = await api.post('/advertiser/properties').set(bearer(owner.accessToken)).send({ ...completeListing(), status: 'published', featured: true, ownerId: admin.userId });
      expect(created.status).toBe(400);
      expect(errorCode(created)).toBe('validation_error');
    });
  });

  describe('API4 · consumo de recursos', () => {
    it('rechaza cuerpos JSON demasiado grandes o mal formados con 413/400, no 500', async () => {
      const user = await register(t);
      const big = await client(t).patch('/me').set(bearer(user.accessToken)).set('Content-Type', 'application/json').send(`{"name":"${'a'.repeat(120_000)}"}`);
      expect(big.status).toBe(413);
      expect(errorCode(big)).toBe('payload_too_large');

      const broken = await client(t).post('/auth/login').set('Content-Type', 'application/json').send('{"email":');
      expect(broken.status).toBe(400);
      expect(errorCode(broken)).toBe('invalid_json');
      expect(broken.body.error.message).not.toMatch(/JSON input|position/);
    });

    it('limita el tamaño de página de los listados', async () => {
      expect((await client(t).get('/properties?pageSize=500')).status).toBe(400);
    });

    it('comprueba la firma real de los archivos subidos', async () => {
      const owner = await verifiedAdvertiser(t, admin, 'starter');
      const draft = await expectStatus(client(t).post('/advertiser/properties').set(bearer(owner.accessToken)).send(completeListing()), 201);
      const fake = await client(t)
        .post(`/advertiser/properties/${draft.body.id}/media`)
        .set(bearer(owner.accessToken))
        .field('kind', 'image')
        .attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'foto.png', contentType: 'image/png' });
      expect(fake.status).toBe(415);
    });
  });

  describe('API5 · autorización por función', () => {
    it('las rutas de administración exigen rol ADMIN y el intento queda registrado', async () => {
      const api = client(t);
      const user = await register(t);
      const advertiser = await register(t, { intent: 'publicar', profile: 'particular' });

      for (const path of ['/admin/stats', '/admin/properties', '/admin/advertisers']) {
        expect((await api.get(path)).status).toBe(401);
        expect((await api.get(path).set(bearer(user.accessToken))).status).toBe(403);
        expect((await api.get(path).set(bearer(advertiser.accessToken))).status).toBe(403);
        expect((await api.get(path).set(bearer(admin.accessToken))).status).toBe(200);
      }
      expect(securityLog.mock.calls.filter(([event]) => event === 'access_forbidden')).toHaveLength(6);
    });

    it('un comprador no puede usar las rutas del anunciante', async () => {
      const buyer = await register(t);
      const res = await client(t).get('/advertiser/properties').set(bearer(buyer.accessToken));
      expect(res.status).toBe(403);
      expect(errorReason(res)).toBeDefined();
    });
  });

  describe('API8 · configuración', () => {
    it('envía cabeceras de seguridad, oculta la tecnología y no cachea respuestas privadas', async () => {
      const user = await register(t);
      const res = await client(t).get('/auth/me').set(bearer(user.accessToken));
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['strict-transport-security']).toBeDefined();
      expect(res.headers['cache-control']).toMatch(/no-store/);

      const cors = await request(t.http).options(`${API}/properties`).set('Origin', 'https://atacante.example').set('Access-Control-Request-Method', 'GET');
      expect(cors.headers['access-control-allow-origin']).toBeUndefined();
    });

    it.each(['/properties', '/properties/map-points', '/properties/facets', '/plans', '/services', '/health'])(
      'GET %s es pública y ninguna caché intermedia la reutiliza sin consultar', async (path) => {
        const res = await expectStatus(client(t).get(path), 200);
        expect(res.headers['cache-control']).toBe('no-cache');
      });

    it('una respuesta pública sin cambios se revalida con 304 y sin cuerpo', async () => {
      const first = await expectStatus(client(t).get('/plans'), 200);
      const again = await client(t).get('/plans').set('If-None-Match', first.headers.etag);
      expect(again.status).toBe(304);
      expect(again.text).toBeFalsy();
      expect(again.headers['cache-control']).toBe('no-cache');
    });

    it('un anuncio que no existe tampoco se guarda: podría publicarse después', async () => {
      const res = await expectStatus(client(t).get('/properties/no-existe'), 404);
      expect(res.headers['cache-control']).toBe('no-cache');
    });

    it('enviar un token a una ruta pública no cambia cómo se guarda', async () => {
      const user = await register(t);
      const res = await expectStatus(client(t).get('/plans').set(bearer(user.accessToken)), 200);
      expect(res.headers['cache-control']).toBe('no-cache');
    });

    it('los errores internos no filtran detalles', async () => {
      const res = await client(t).get('/properties/%E0%A4%A');
      expect(res.status).toBeLessThan(500);
      expect(JSON.stringify(res.body)).not.toMatch(/stack|prisma|node_modules/i);
    });
  });
});
