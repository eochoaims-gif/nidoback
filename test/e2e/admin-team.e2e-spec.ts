import { bearer, client, errorCode, errorReason, login, register, strongPassword, uniqueEmail, type Session } from './support/api';
import { adminSession, expectStatus } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

describe('Gestión de administradores (e2e)', () => {
  let t: TestApp;
  let admin: Session;

  const invite = (body: object = {}, session = admin) =>
    client(t).post('/admin/admins').set(bearer(session.accessToken)).send({ email: uniqueEmail('nuevo'), name: 'Persona Invitada', password: session.password, ...body });
  const tokenOf = (inviteUrl: string) => new URL(inviteUrl).hash.replace('#token=', '');
  const accept = (inviteUrl: string, password: string) => client(t).post('/auth/password/reset').send({ token: tokenOf(inviteUrl), newPassword: password });
  const revoke = (id: string, session = admin) =>
    client(t).delete(`/admin/admins/${id}`).set(bearer(session.accessToken)).send({ password: session.password, reason: 'Deja el equipo' });

  async function activeAdmin(): Promise<Session> {
    const email = uniqueEmail('activo');
    const password = strongPassword();
    const { inviteUrl } = (await expectStatus(invite({ email }), 201)).body;
    await expectStatus(accept(inviteUrl, password), [200, 204]);
    return login(t, { email, password });
  }

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  it('invita, la persona elige su contraseña y entra como administradora', async () => {
    const email = uniqueEmail('ana');
    const res = await expectStatus(invite({ email: email.toUpperCase(), language: 'de-CH' }), 201);
    expect(res.body.user).toMatchObject({ email, role: 'ADMIN', invitationPending: true });
    expect(res.body.inviteUrl).toContain('/de-CH/restablecer-contrasena#token=');
    expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');

    // Mientras no elige contraseña nadie puede entrar, ni siquiera con el valor guardado.
    for (const password of ['pendiente', '!pending', strongPassword()]) {
      expect((await client(t).post('/auth/login').send({ email, password })).status).toBe(401);
    }
    // «Olvidé mi contraseña» no anula la invitación.
    await client(t).post('/auth/password/forgot').send({ email });

    // Un administrador necesita al menos 12 caracteres.
    const short = await accept(res.body.inviteUrl, 'Kx7-pq2Z');
    expect(short.status).toBe(400);
    expect(errorCode(short)).toBe('weak_password');
    expect(short.body.error.details.reasons).toContain('too_short');

    const password = strongPassword();
    await expectStatus(accept(res.body.inviteUrl, password), [200, 204]);
    expect((await accept(res.body.inviteUrl, strongPassword())).status).toBe(400);

    const session = await login(t, { email, password });
    await expectStatus(client(t).get('/admin/properties/stats').set(bearer(session.accessToken)), 200);
    const listed = await expectStatus(client(t).get('/admin/users?role=ADMIN').set(bearer(admin.accessToken)), 200);
    expect(listed.body.items.find((user: { email: string }) => user.email === email).invitationPending).toBe(false);

    const renew = await client(t).post(`/admin/admins/${session.userId}/invitation`).set(bearer(admin.accessToken)).send({ password: admin.password });
    expect(renew.status).toBe(409);
    expect(errorCode(renew)).toBe('invitation_already_accepted');
  });

  it('renovar la invitación anula el enlace anterior', async () => {
    const first = (await expectStatus(invite(), 201)).body;
    const second = (await expectStatus(
      client(t).post(`/admin/admins/${first.user.id}/invitation`).set(bearer(admin.accessToken)).send({ password: admin.password }), 200,
    )).body;
    expect((await accept(first.inviteUrl, strongPassword())).status).toBe(400);
    await expectStatus(accept(second.inviteUrl, strongPassword()), [200, 204]);
  });

  it('exige rol de administrador, su contraseña y un correo sin cuenta', async () => {
    const user = await register(t);
    expect((await invite({}, user)).status).toBe(403);
    expect((await client(t).post('/admin/admins').send({})).status).toBe(401);

    const wrong = await invite({ password: 'otra-cosa-distinta' });
    expect(wrong.status).toBe(401);
    expect(errorReason(wrong)).toBe('invalid_credentials');
    expect((await invite({ password: undefined })).status).toBe(400);

    const taken = await invite({ email: user.email });
    expect(taken.status).toBe(409);
    expect(errorCode(taken)).toBe('email_taken');
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: user.userId } })).role).toBe('USER');
    expect((await revoke(user.userId)).status).toBe(404);
  });

  it('retirar el acceso surte efecto al instante y conserva la cuenta', async () => {
    const other = await activeAdmin();
    expect(errorReason(await revoke(admin.userId))).toBe('own_account');
    await expectStatus(revoke(other.userId), 204);
    expect((await client(t).get('/admin/users').set(bearer(other.accessToken))).status).toBe(401);
    const session = await login(t, other);
    expect((await client(t).get('/admin/users').set(bearer(session.accessToken))).status).toBe(403);
  });

  it('cancelar una invitación borra la cuenta y el enlace', async () => {
    const { user, inviteUrl } = (await expectStatus(invite(), 201)).body;
    await expectStatus(revoke(user.id), 204);
    expect(await t.prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect((await accept(inviteUrl, strongPassword())).status).toBe(400);
  });

  it('si dos administradores se retiran el acceso a la vez, queda uno', async () => {
    const a = await activeAdmin();
    const b = await activeAdmin();
    const results = await Promise.all([revoke(b.userId, a), revoke(a.userId, b)]);
    expect(results.filter((res) => res.status === 204)).toHaveLength(1);
    expect(await t.prisma.user.count({ where: { id: { in: [a.userId, b.userId] }, role: 'ADMIN' } })).toBe(1);
  });
});
