import { randomUUID } from 'node:crypto';
import { SecurityEvents } from '../../src/common/security/security-events.service';
import { TokenService } from '../../src/modules/auth/token.service';
import { bearer, client, register, type Session } from './support/api';
import { adminSession, expectStatus, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

interface Row { event: string; userId: string | null; actorId: string | null; detail: string | null; ip: string | null }
const DAY_MS = 24 * 60 * 60 * 1000;

describe('Registro de auditoría de seguridad (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let owner: Session;

  const list = async (query = '') => (await expectStatus(client(t).get(`/admin/security-events?pageSize=100&${query}`).set(bearer(admin.accessToken)), 200)).body as { items: Row[]; total: number };
  /** El evento se guarda sin retrasar la respuesta: se espera a que aparezca. */
  const waitFor = async (event: string, query = ''): Promise<Row> => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const row = (await list(`event=${event}&${query}`)).items[0];
      if (row) return row;
      t.throttler.reset();
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`No se registró ${event}.`);
  };

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    owner = await verifiedAdvertiser(t, admin, 'starter');
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  it('registra quién hizo qué: acceso de administración, revisión y documentos de identidad', async () => {
    expect(await waitFor('admin_login')).toMatchObject({ userId: admin.userId, ip: expect.any(String) });
    expect(await waitFor('verification_reviewed')).toMatchObject({ userId: owner.userId, actorId: admin.userId, detail: 'decision=approve' });

    await expectStatus(client(t).get(`/admin/advertisers/${owner.userId}/documents/identity/file`).set(bearer(admin.accessToken)), 200);
    expect(await waitFor('identity_document_viewed')).toMatchObject({ userId: owner.userId, actorId: admin.userId, detail: 'kind=identity' });

    // El titular que abre su propio documento no genera un acceso de administración.
    await expectStatus(client(t).get('/me/advertiser/documents/identity/file').set(bearer(owner.accessToken)), 200);
    expect((await list('event=identity_document_viewed')).total).toBe(1);
  });

  it('registra la exportación de datos y las confirmaciones de contraseña fallidas', async () => {
    const user = await register(t);
    await expectStatus(client(t).get('/users/me/export').set(bearer(user.accessToken)), 200);
    await waitFor('account_data_exported', `userId=${user.userId}`);
    await client(t).delete('/users/me').set(bearer(user.accessToken)).set('Origin', 'http://localhost:3000').send({ password: 'no-es-la-clave' });
    await waitFor('account_deletion_failed', `userId=${user.userId}`);
  });

  it('solo la administración lo consulta, con filtros validados', async () => {
    expect((await client(t).get('/admin/security-events')).status).toBe(401);
    expect((await client(t).get('/admin/security-events').set(bearer(owner.accessToken))).status).toBe(403);
    for (const query of ['event=otro', 'userId=x', 'from=ayer', 'pageSize=101']) {
      expect((await client(t).get(`/admin/security-events?${query}`).set(bearer(admin.accessToken))).status).toBe(400);
    }
    // Por administrador que actuó y por fechas.
    expect((await list(`userId=${admin.userId}&event=verification_reviewed`)).total).toBe(1);
    expect((await list('from=2020-01-01&to=2020-01-02')).total).toBe(0);
  });

  it('las filas no se pueden modificar ni borrar antes de un año', async () => {
    const recent = await t.prisma.securityAuditLog.create({ data: { event: 'login_failed', createdAt: new Date(Date.now() - 364 * DAY_MS) } });
    const old = await t.prisma.securityAuditLog.create({ data: { event: 'login_failed', createdAt: new Date(Date.now() - 366 * DAY_MS) } });
    await expect(t.prisma.securityAuditLog.update({ where: { id: recent.id }, data: { detail: 'x' } })).rejects.toThrow();
    await expect(t.prisma.securityAuditLog.update({ where: { id: old.id }, data: { detail: 'x' } })).rejects.toThrow();
    await expect(t.prisma.securityAuditLog.delete({ where: { id: recent.id } })).rejects.toThrow();

    expect(await t.app.get(SecurityEvents).purgeExpired()).toBe(1);
    expect(await t.prisma.securityAuditLog.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await t.prisma.securityAuditLog.findUnique({ where: { id: recent.id } })).not.toBeNull();
  });

  it('borra las sesiones caducadas hace más de 30 días y conserva las demás', async () => {
    const session = (days: number) => ({ userId: owner.userId, familyId: randomUUID(), tokenHash: randomUUID(), expiresAt: new Date(Date.now() - days * DAY_MS) });
    await t.prisma.refreshToken.createMany({ data: [session(31), session(29)] });
    const before = await t.prisma.refreshToken.count();
    expect(await t.app.get(TokenService).purgeExpired()).toBe(1);
    expect(await t.prisma.refreshToken.count()).toBe(before - 1);
  });
});
