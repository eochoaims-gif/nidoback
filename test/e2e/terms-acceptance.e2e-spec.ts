import { bearer, client, errorCode, strongPassword, uniqueEmail } from './support/api';
import { expectStatus } from './support/flows';
import { createTestApp, resetDatabase, type TestApp } from './support/test-app';

describe('Aceptación de los términos al registrarse (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  const input = () => ({ name: 'Laura Meier', email: uniqueEmail('terminos'), password: strongPassword(), intent: 'buscar' });

  it('guarda la versión con la hora del servidor, la exporta y la borra con la cuenta', async () => {
    const api = client(t);
    const body = input();
    const before = Date.now();
    const res = await expectStatus(api.post('/auth/register').send({ ...body, acceptedTermsVersion: '2026-12-22' }), 201);
    const userId = res.body.user.id as string;

    const rows = await t.prisma.termsAcceptance.findMany({ where: { userId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].version).toBe('2026-12-22');
    expect(Math.abs(rows[0].acceptedAt.getTime() - before)).toBeLessThan(60_000);

    const auth = bearer(res.body.accessToken as string);
    const exported = await expectStatus(api.get('/users/me/export').set(auth), 200);
    expect(exported.body.termsAcceptances).toEqual([{ version: '2026-12-22', acceptedAt: rows[0].acceptedAt.toISOString() }]);

    await expectStatus(api.delete('/users/me').set(auth).send({ password: body.password }), 204);
    expect(await t.prisma.termsAcceptance.count({ where: { userId } })).toBe(0);
  });

  it('un cliente que no la envía puede registrarse, sin constancia', async () => {
    const res = await expectStatus(client(t).post('/auth/register').send(input()), 201);
    expect(await t.prisma.termsAcceptance.count({ where: { userId: res.body.user.id } })).toBe(0);
  });

  it('rechaza una versión con otro formato y no crea la cuenta', async () => {
    const body = input();
    for (const acceptedTermsVersion of ['si', true, '2026-12-22; x']) {
      const res = await client(t).post('/auth/register').send({ ...body, acceptedTermsVersion });
      expect(res.status).toBe(400);
      expect(errorCode(res)).toBe('validation_error');
    }
    expect(await t.prisma.user.count({ where: { email: body.email } })).toBe(0);
  });
});
