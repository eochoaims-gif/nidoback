import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import request from 'supertest';
import { bearer, client, errorCode, errorReason, login, type Session } from './support/api';
import { adminSession, expectStatus, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

describe('Cuenta: exportación y eliminación de datos (e2e)', () => {
  let t: TestApp;
  let admin: Session;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  it('exporta los datos propios sin secretos', async () => {
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    await publishedListing(t, advertiser, admin);
    const res = await expectStatus(client(t).get('/users/me/export').set(bearer(advertiser.accessToken)), 200);

    expect(res.headers['content-disposition']).toMatch(/attachment; filename="nido-datos-\d{4}-\d{2}-\d{2}\.json"/);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body).toMatchObject({ format: 'nido-account-export', version: 1, user: { email: advertiser.email } });
    expect(res.body.advertiser.verificationStatus).toBe('approved');
    expect(res.body.properties).toHaveLength(1);
    expect(res.body.properties[0].media[0].file.url).toMatch(/\/media\/properties\/[0-9a-f-]{36}\/images\/.+\.webp$/);
    expect(res.body.sessions.length).toBeGreaterThan(0);
    // Documento privado: metadatos sí, enlace no.
    expect(res.body.files.find((file: { visibility: string }) => file.visibility === 'private').url).toBeNull();

    const text = JSON.stringify(res.body);
    for (const secret of ['passwordHash', 'tokenHash', 'tokenVersion', 'failedLoginCount', 'storageKey', advertiser.password]) {
      expect(text).not.toContain(secret);
    }
  });

  it('elimina la cuenta con todos sus anuncios, archivos y sesiones', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const { slug } = await publishedListing(t, advertiser, admin);
    const files = await t.prisma.storedFile.findMany({ where: { ownerId: advertiser.userId } });
    expect(files.length).toBeGreaterThanOrEqual(2); // foto del anuncio + documento de identidad
    const photo = files.find((file) => file.visibility === 'public')!;
    expect((await request(t.http).get(`/media/${photo.storageKey}`)).status).toBe(200);

    const auth = bearer(advertiser.accessToken);
    // Requiere la contraseña correcta.
    const wrong = await api.delete('/users/me').set(auth).send({ password: 'no-es-la-buena' });
    expect(wrong.status).toBe(401);
    expect(await t.prisma.user.count({ where: { id: advertiser.userId } })).toBe(1);

    const deleted = await expectStatus(api.delete('/users/me').set(auth).send({ password: advertiser.password }), 204);
    expect(String(deleted.headers['set-cookie'])).toMatch(/nido_refresh=;/);

    expect(await t.prisma.user.count({ where: { id: advertiser.userId } })).toBe(0);
    expect(await t.prisma.storedFile.count({ where: { ownerId: advertiser.userId } })).toBe(0);
    expect(await t.prisma.property.count({ where: { ownerId: advertiser.userId } })).toBe(0);
    expect((await request(t.http).get(`/media/${photo.storageKey}`)).status).toBe(404);
    // Tampoco queda la carpeta vacía del anuncio.
    expect(existsSync(join(process.env.STORAGE_LOCAL_DIR!, 'public', dirname(photo.storageKey)))).toBe(false);
    expect((await api.get(`/properties/${slug}`)).status).toBe(404);
    // El token ya no sirve y no se puede volver a entrar.
    expect((await api.get('/users/me').set(auth)).status).toBe(401);
    expect((await api.post('/auth/login').send({ email: advertiser.email, password: advertiser.password })).status).toBe(401);
  });

  it('un administrador no puede borrarse a sí mismo desde la API', async () => {
    const res = await client(t).delete('/users/me').set(bearer(admin.accessToken)).send({ password: admin.password });
    expect(res.status).toBe(403);
    expect(errorReason(res) ?? errorCode(res)).toBe('admin_account');
    expect(await t.prisma.user.count({ where: { id: admin.userId } })).toBe(1);
    // Sigue pudiendo entrar.
    await login(t, admin);
  });

  it('otro origen no puede borrar la cuenta (CSRF)', async () => {
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const res = await request(t.http)
      .delete('/api/v1/users/me')
      .set('Origin', 'https://atacante.example')
      .set(bearer(advertiser.accessToken))
      .send({ password: advertiser.password });
    expect(res.status).toBe(403);
    expect(await t.prisma.user.count({ where: { id: advertiser.userId } })).toBe(1);
  });
});
