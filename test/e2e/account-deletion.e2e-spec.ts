import request from 'supertest';
import { AccountDeletionService, hashDeletionToken } from '../../src/modules/auth/account-deletion.service';
import { bearer, client, errorCode, errorReason, register, type Session } from './support/api';
import { adminSession, expectStatus, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const MINUTE = 60_000;

describe('Eliminar la cuenta con un enlace por correo (e2e)', () => {
  let t: TestApp;
  let admin: Session;

  const ask = (user: Session) => client(t).post('/users/me/deletion-request').set(bearer(user.accessToken));
  const check = (token: unknown) => client(t).post('/users/deletion/check').send({ token });
  const confirm = (token: unknown) => client(t).post('/users/deletion/confirm').send({ token });
  const exists = async (user: Session) => (await t.prisma.user.count({ where: { id: user.userId } })) === 1;
  const mails = (user: Session) => t.mailer.to(user.email).filter((mail) => mail.text.includes('/eliminar-cuenta#token='));
  /** El envío no se espera en la petición. */
  const lastToken = async (user: Session, count = 1): Promise<string> => {
    for (let attempt = 0; mails(user).length < count && attempt < 40; attempt++) await new Promise((resolve) => setTimeout(resolve, 25));
    expect(mails(user)).toHaveLength(count);
    return /#token=([\w-]+)/.exec(mails(user)[count - 1].text)![1];
  };
  const linkFor = async (user: Session) => {
    await expectStatus(ask(user), 202);
    return lastToken(user);
  };
  /** Simula que los enlaces ya pedidos son de hace un rato. */
  const age = (user: Session, ms: number) => t.prisma.accountDeletionToken.updateMany({ where: { userId: user.userId }, data: { createdAt: new Date(Date.now() - ms) } });
  const rejected = async (token: unknown) => {
    for (const res of [await check(token), await confirm(token)]) expect([res.status, errorCode(res)]).toEqual([400, 'invalid_deletion_token']);
  };

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
  });
  afterAll(() => t.close());
  beforeEach(() => {
    t.throttler.reset();
    t.mailer.enabled = true;
  });

  it('pide el enlace, lo consulta sin gastarlo y elimina la cuenta con todo lo suyo', async () => {
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    t.mailer.enabled = false; // con el correo activo, publicar exige haber confirmado la dirección
    const { slug } = await publishedListing(t, advertiser, admin);
    t.mailer.enabled = true;
    const token = await linkFor(advertiser);

    // Abrirlo varias veces (un filtro de correo) no borra nada.
    for (let i = 0; i < 3; i++) {
      const res = await expectStatus(check(token), 200);
      expect(res.body).toEqual({ email: advertiser.email });
      expect(res.headers['cache-control']).toContain('no-store');
    }
    expect(await exists(advertiser)).toBe(true);

    const deleted = await expectStatus(confirm(token), 204);
    expect(String(deleted.headers['set-cookie'])).toMatch(/nido_refresh=;/);
    expect(await exists(advertiser)).toBe(false);
    expect(await t.prisma.property.count({ where: { ownerId: advertiser.userId } })).toBe(0);
    expect(await t.prisma.storedFile.count({ where: { ownerId: advertiser.userId } })).toBe(0);
    expect((await client(t).get(`/properties/${slug}`)).status).toBe(404);
    expect((await client(t).get('/users/me').set(bearer(advertiser.accessToken))).status).toBe(401);
    await rejected(token);
  });

  it('el correo va en el idioma de la cuenta, con el token en el fragmento, y en la base solo queda su hash', async () => {
    const user = await register(t);
    await expectStatus(client(t).patch('/users/me').set(bearer(user.accessToken)).send({ language: 'de-CH' }), 200);
    const token = await linkFor(user);
    const [mail] = mails(user);
    expect(mail.subject).toBe('Bestätigen Sie die Löschung Ihres Nido-Kontos');
    expect(mail.text).toMatch(/\/de-CH\/eliminar-cuenta#token=[\w-]{43}/);
    expect(mail.text).toContain('60 Minuten');
    const [row] = await t.prisma.accountDeletionToken.findMany({ where: { userId: user.userId } });
    expect(row.tokenHash).toBe(hashDeletionToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
    const exported = await expectStatus(client(t).get('/users/me/export').set(bearer(user.accessToken)), 200);
    expect(JSON.stringify(exported.body)).not.toContain(row.tokenHash);
  });

  it('sin proveedor de correo lo dice y no crea ningún enlace', async () => {
    t.mailer.enabled = false;
    const user = await register(t);
    const res = await ask(user);
    expect([res.status, errorCode(res)]).toEqual([409, 'email_disabled']);
    expect(await t.prisma.accountDeletionToken.count({ where: { userId: user.userId } })).toBe(0);
  });

  it('uno por minuto y cinco al día; el nuevo anula el anterior', async () => {
    const user = await register(t);
    const first = await linkFor(user);
    const early = await ask(user);
    expect([early.status, errorReason(early)]).toEqual([429, 'email_recently_sent']);
    await expectStatus(check(first), 200); // el rechazo no lo anula

    await age(user, 2 * MINUTE);
    await expectStatus(ask(user), 202);
    const second = await lastToken(user, 2);
    await rejected(first);
    await expectStatus(check(second), 200);

    for (let n = 3; n <= 5; n++) {
      t.throttler.reset();
      await age(user, 2 * MINUTE);
      await expectStatus(ask(user), 202);
    }
    t.throttler.reset();
    await age(user, 2 * MINUTE);
    const sixth = await ask(user);
    expect([sixth.status, errorReason(sixth)]).toEqual([429, 'email_recently_sent']);
    await age(user, 25 * 60 * MINUTE);
    await expectStatus(ask(user), 202);
  });

  it('dos peticiones a la vez envían un solo correo; dos confirmaciones a la vez, un solo borrado', async () => {
    const user = await register(t);
    const asked = await Promise.all([ask(user), ask(user)]);
    expect(asked.map((res) => res.status).sort()).toEqual([202, 429]);
    const token = await lastToken(user);
    const confirmed = await Promise.all([confirm(token), confirm(token)]);
    expect(confirmed.map((res) => res.status).sort()).toEqual([204, 400]);
    expect(await exists(user)).toBe(false);
  });

  it('caduca a los 60 minutos', async () => {
    const user = await register(t);
    const token = await linkFor(user);
    const row = await t.prisma.accountDeletionToken.findFirstOrThrow({ where: { userId: user.userId } });
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(60 * MINUTE);
    await t.prisma.accountDeletionToken.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    await rejected(token);
    expect(await exists(user)).toBe(true);
  });

  it('deja de valer si cambia la contraseña o se bloquea la cuenta', async () => {
    const changed = await register(t);
    const first = await linkFor(changed);
    await expectStatus(client(t).post('/auth/password').set(bearer(changed.accessToken)).send({ currentPassword: changed.password, newPassword: 'Otra-Clave-Larga-2027!' }), [200, 204]);
    await rejected(first);
    expect(await exists(changed)).toBe(true);

    const blocked = await register(t);
    const second = await linkFor(blocked);
    await expectStatus(client(t).post(`/admin/users/${blocked.userId}/block`).set(bearer(admin.accessToken)).send({ reason: 'Fraude' }), [200, 201]);
    await rejected(second);
    expect(await exists(blocked)).toBe(true);
  });

  it('nunca una cuenta de administrador, tampoco si lo fue después de pedirlo', async () => {
    const own = await ask(admin);
    expect([own.status, errorReason(own)]).toEqual([403, 'admin_account']);

    const user = await register(t);
    const token = await linkFor(user);
    await t.prisma.user.update({ where: { id: user.userId }, data: { role: 'ADMIN', tokenVersion: { increment: 1 } } });
    const res = await confirm(token);
    expect([res.status, errorReason(res)]).toEqual([403, 'admin_account']);
    expect(await exists(user)).toBe(true);
  });

  it('sirve para una cuenta de Google sin contraseña', async () => {
    const user = await register(t);
    await t.prisma.user.update({ where: { id: user.userId }, data: { passwordHash: null, googleSub: `sub-${user.userId}` } });
    await expectStatus(confirm(await linkFor(user)), 204);
    expect(await exists(user)).toBe(false);
  });

  it('exige sesión y origen de confianza para pedirlo, y valida el token', async () => {
    expect((await client(t).post('/users/me/deletion-request')).status).toBe(401);
    const user = await register(t);
    const foreign = await request(t.http).post('/api/v1/users/me/deletion-request').set('Origin', 'https://atacante.example').set(bearer(user.accessToken));
    expect(foreign.status).toBe(403);
    expect(await t.prisma.accountDeletionToken.count({ where: { userId: user.userId } })).toBe(0);

    await rejected('no-existe');
    for (const token of [undefined, '', 5, { a: 1 }, 'x'.repeat(201)]) {
      const res = await check(token);
      expect([res.status, errorCode(res)]).toEqual([400, 'validation_error']);
    }
  });

  it('si el proveedor falla, no elimina nada y se puede pedir otro al minuto', async () => {
    const user = await register(t);
    const send = jest.spyOn(t.mailer, 'send').mockRejectedValue(new Error('sin conexión'));
    await expectStatus(ask(user), 202);
    expect(mails(user)).toHaveLength(0);
    send.mockRestore();
    await age(user, 2 * MINUTE);
    await expectStatus(ask(user), 202);
    await expectStatus(check(await lastToken(user)), 200);
  });

  it('limita los intentos por IP y purga los enlaces antiguos', async () => {
    const statuses: number[] = [];
    for (let n = 0; n < 11; n++) statuses.push((await check('no-existe')).status);
    expect(statuses.slice(0, 10).every((status) => status === 400)).toBe(true);
    expect(statuses[10]).toBe(429);

    const user = await register(t);
    await linkFor(user);
    const service = t.app.get(AccountDeletionService);
    await service.purgeExpired();
    expect(await t.prisma.accountDeletionToken.count({ where: { userId: user.userId } })).toBe(1);
    await t.prisma.accountDeletionToken.updateMany({ where: { userId: user.userId }, data: { expiresAt: new Date(Date.now() - 25 * 60 * MINUTE) } });
    await service.purgeExpired();
    expect(await t.prisma.accountDeletionToken.count({ where: { userId: user.userId } })).toBe(0);
  });
});
