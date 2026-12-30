import { randomUUID } from 'node:crypto';
import { bearer, client, cookie, errorCode, errorReason, refreshCookieHeader, register, strongPassword, uniqueEmail } from './support/api';
import { googleToken, useTestGoogleKeys } from './support/google';
import { createTestApp, resetDatabase, type TestApp } from './support/test-app';

interface GoogleAccount { sub: string; email: string; userId: string; auth: Record<string, string>; refresh: string }

const MINUTE = 60;
const issuedAgo = (seconds: number) => {
  const iat = Math.floor(Date.now() / 1000) - seconds;
  return { iat, exp: iat + 3600 };
};

describe('Confirmar la identidad con Google (e2e)', () => {
  let t: TestApp;
  let keys: jest.SpyInstance;

  /** Cuenta creada con Google: sin contraseña. */
  const googleAccount = async (): Promise<GoogleAccount> => {
    const sub = randomUUID();
    const email = uniqueEmail('google');
    const res = await client(t).post('/auth/google').send({ credential: googleToken({ sub, email }), intent: 'buscar', acceptedTermsVersion: '2026-12-22' });
    expect(res.status).toBe(201);
    return { sub, email, userId: res.body.user.id, auth: bearer(res.body.accessToken), refresh: cookie(res, 'nido_refresh')! };
  };
  const remove = (account: { auth: Record<string, string> }, body: object) => client(t).delete('/users/me').set(account.auth).send(body);
  const setPassword = (account: { auth: Record<string, string> }, body: object) => client(t).post('/auth/password').set(account.auth).send(body);
  const exists = async (id: string) => (await t.prisma.user.count({ where: { id } })) === 1;
  const passwordHash = async (id: string) => (await t.prisma.user.findUniqueOrThrow({ where: { id } })).passwordHash;

  /** Confirmaciones que no deben valer para la cuenta indicada. */
  const REJECTED: [string, (account: GoogleAccount) => string, string][] = [
    ['de otra cuenta de Google', () => googleToken(), 'google_wrong_account'],
    ['de otra cuenta de Google con el mismo correo', ({ email }) => googleToken({ email }), 'google_wrong_account'],
    ['de hace más de 10 minutos', ({ sub, email }) => googleToken({ sub, email, ...issuedAgo(11 * MINUTE) }), 'google_token_invalid'],
    ['firmada con otra clave', ({ sub, email }) => googleToken({ sub, email }, { forged: true }), 'google_token_invalid'],
    ['emitida para otra web', ({ sub, email }) => googleToken({ sub, email, aud: 'otra.apps.googleusercontent.com' }), 'google_token_invalid'],
  ];

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    keys = useTestGoogleKeys(t);
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  describe('eliminar la cuenta', () => {
    it('una cuenta de Google se elimina confirmando con Google', async () => {
      const account = await googleAccount();
      const res = await remove(account, { googleCredential: googleToken({ sub: account.sub, email: account.email }) });
      expect(res.status).toBe(204);
      expect(String(res.headers['set-cookie'])).toMatch(/nido_refresh=;/);
      expect(await exists(account.userId)).toBe(false);
      expect((await client(t).get('/users/me').set(account.auth)).status).toBe(401);
      // La cuenta de Google queda libre: puede registrarse otra vez desde cero.
      const again = await client(t).post('/auth/google').send({ credential: googleToken({ sub: account.sub, email: account.email }) });
      expect(errorCode(again)).toBe('google_signup_required');
    });

    it('acepta una confirmación de hace 9 minutos y que el correo de Google haya cambiado', async () => {
      const account = await googleAccount();
      const googleCredential = googleToken({ sub: account.sub, email: uniqueEmail('nuevo'), ...issuedAgo(9 * MINUTE) });
      expect((await remove(account, { googleCredential })).status).toBe(204);
    });

    it.each(REJECTED)('rechaza una confirmación %s y conserva la cuenta', async (_case, credential, reason) => {
      const account = await googleAccount();
      const res = await remove(account, { googleCredential: credential(account) });
      expect(res.status).toBe(401);
      expect(errorReason(res)).toBe(reason);
      expect(await exists(account.userId)).toBe(true);
      // Un fallo no cierra la sesión.
      expect((await client(t).get('/users/me').set(account.auth)).status).toBe(200);
    });

    it('una cuenta sin Google vinculado no se elimina con el Google de su mismo correo', async () => {
      const owner = await register(t);
      const auth = bearer(owner.accessToken);
      const res = await remove({ auth }, { googleCredential: googleToken({ email: owner.email }) });
      expect(errorReason(res)).toBe('google_wrong_account');
      expect(await exists(owner.userId)).toBe(true);
      expect((await remove({ auth }, { password: owner.password })).status).toBe(204);
    });

    it('sin contraseña elegida, ninguna contraseña vale', async () => {
      const account = await googleAccount();
      for (const password of ['cualquiera', '!pending', 'null']) {
        expect(errorReason(await remove(account, { password }))).toBe('invalid_credentials');
      }
      expect(await exists(account.userId)).toBe(true);
    });

    it('valida el cuerpo', async () => {
      const account = await googleAccount();
      for (const body of [{}, { password: '' }, { googleCredential: null }, { googleCredential: '' }, { googleCredential: 'no-es-un-token' }]) {
        const res = await remove(account, body);
        expect(res.status).toBe(400);
        expect(errorCode(res)).toBe('validation_error');
        t.throttler.reset();
      }
      expect(await exists(account.userId)).toBe(true);
    });

    it('si Google no responde, contesta 503 y no elimina nada', async () => {
      const account = await googleAccount();
      keys.mockRejectedValueOnce(new Error('sin red'));
      const res = await remove(account, { googleCredential: googleToken({ sub: account.sub }) });
      expect(res.status).toBe(503);
      expect(errorReason(res)).toBe('google_unavailable');
      expect(await exists(account.userId)).toBe(true);
    });
  });

  describe('primera contraseña', () => {
    it('se elige confirmando con Google, cierra las sesiones y sirve para entrar', async () => {
      const account = await googleAccount();
      const newPassword = strongPassword();
      expect((await setPassword(account, { newPassword, googleCredential: googleToken({ sub: account.sub }) })).status).toBeLessThan(300);

      expect((await client(t).post('/auth/refresh').set(refreshCookieHeader(account.refresh))).status).toBe(401);
      const session = await client(t).post('/auth/login').send({ email: account.email, password: newPassword });
      expect(session.status).toBe(200);
      expect(session.body.user.hasPassword).toBe(true);
      // Google sigue vinculado: puede entrar de las dos formas.
      expect((await client(t).post('/auth/google').send({ credential: googleToken({ sub: account.sub, email: account.email }) })).status).toBe(200);
    });

    it.each(REJECTED)('rechaza una confirmación %s y sigue sin contraseña', async (_case, credential, reason) => {
      const account = await googleAccount();
      const res = await setPassword(account, { newPassword: strongPassword(), googleCredential: credential(account) });
      expect(res.status).toBe(401);
      expect(errorReason(res)).toBe(reason);
      expect(await passwordHash(account.userId)).toBeNull();
    });

    it('con contraseña ya elegida, Google no sirve para cambiarla: se pide la actual', async () => {
      const account = await googleAccount();
      const first = strongPassword();
      await setPassword(account, { newPassword: first, googleCredential: googleToken({ sub: account.sub }) });
      const login = await client(t).post('/auth/login').send({ email: account.email, password: first });
      const auth = bearer(login.body.accessToken);
      const before = await passwordHash(account.userId);

      const res = await setPassword({ auth }, { newPassword: strongPassword(), googleCredential: googleToken({ sub: account.sub }) });
      expect(res.status).toBe(409);
      expect(errorCode(res)).toBe('password_already_set');
      expect(await passwordHash(account.userId)).toBe(before);
      expect((await setPassword({ auth }, { newPassword: strongPassword(), currentPassword: first })).status).toBeLessThan(300);
    });

    it('dos peticiones a la vez: solo una elige la contraseña', async () => {
      const account = await googleAccount();
      const passwords = [strongPassword(), strongPassword()];
      const results = await Promise.all(passwords.map((newPassword) => setPassword(account, { newPassword, googleCredential: googleToken({ sub: account.sub }) })));
      const accepted = results.map((res) => res.status < 300);
      expect(accepted.filter(Boolean)).toHaveLength(1);
      for (const [index, password] of passwords.entries()) {
        expect((await client(t).post('/auth/login').send({ email: account.email, password })).status).toBe(accepted[index] ? 200 : 401);
      }
    });

    it('aplica las mismas reglas de contraseña y exige una de las dos confirmaciones', async () => {
      const account = await googleAccount();
      const googleCredential = googleToken({ sub: account.sub });
      for (const body of [{ newPassword: 'corta', googleCredential }, { newPassword: strongPassword() }, { googleCredential }]) {
        const res = await setPassword(account, body);
        expect(res.status).toBe(400);
        t.throttler.reset();
      }
      expect(await passwordHash(account.userId)).toBeNull();
    });
  });
});
