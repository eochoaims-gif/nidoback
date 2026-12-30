import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { bearer, client, cookie, errorCode, errorReason, login, refreshCookieHeader, register, strongPassword, uniqueEmail } from './support/api';
import { googleToken, useTestGoogleKeys } from './support/google';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const SIGNUP = { intent: 'buscar', acceptedTermsVersion: '2026-12-22' } as const;
const PICTURE = 'https://lh3.googleusercontent.com/a/foto=s96-c';

describe('Acceso y registro con Google (e2e)', () => {
  let t: TestApp;
  let keys: jest.SpyInstance;
  let download: jest.SpyInstance;
  let photo: Buffer;

  const google = (body: object) => client(t).post('/auth/google').send(body);
  const events = (userId: string) => t.prisma.securityAuditLog.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  const eventually = async (check: () => Promise<void>) => {
    for (let attempt = 0; ; attempt++) {
      try { return await check(); } catch (error) { if (attempt > 40) throw error; await new Promise((resolve) => setTimeout(resolve, 50)); }
    }
  };

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    keys = useTestGoogleKeys(t);
    photo = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#336699' } }).jpeg().toBuffer();
  });
  afterAll(() => t.close());
  beforeEach(() => {
    t.throttler.reset();
    download = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array(photo)));
  });
  afterEach(() => download.mockRestore());

  describe('token', () => {
    it.each([
      ['firmado con otra clave', () => googleToken({}, { forged: true })],
      ['caducado', () => { const past = Math.floor(Date.now() / 1000) - 7200; return googleToken({ iat: past, exp: past + 3600 }); }],
      ['emitido para otra web', () => googleToken({ aud: 'otra.apps.googleusercontent.com' })],
      ['de otro emisor', () => googleToken({ iss: 'https://atacante.example' })],
      ['sin correo', () => googleToken({ email: undefined })],
    ])('rechaza un token %s y no crea la cuenta', async (_case, token) => {
      const before = await t.prisma.user.count();
      const res = await google({ credential: token(), ...SIGNUP });
      expect(res.status).toBe(401);
      expect(errorReason(res)).toBe('google_token_invalid');
      expect(await t.prisma.user.count()).toBe(before);
    });

    it.each([false, undefined, 'true'])('rechaza el correo que Google no ha verificado (%p)', async (email_verified) => {
      const res = await google({ credential: googleToken({ email_verified }), ...SIGNUP });
      expect(res.status).toBe(401);
      expect(errorReason(res)).toBe('google_email_unverified');
    });

    it('si no se pueden pedir las claves de Google responde 503, no «token no válido»', async () => {
      keys.mockRejectedValueOnce(new Error('sin red'));
      const res = await google({ credential: googleToken() });
      expect(res.status).toBe(503);
      expect(errorReason(res)).toBe('google_unavailable');
    });

    it('valida el cuerpo y el origen de la petición', async () => {
      for (const body of [{}, { credential: 'no-es-un-token' }, { credential: googleToken(), role: 'ADMIN' }, { credential: googleToken(), ...SIGNUP, intent: 'publicar' }]) {
        const res = await google(body);
        expect(res.status).toBe(400);
        expect(errorCode(res)).toBe('validation_error');
      }
      const foreign = await client(t).raw.post('/api/v1/auth/google').set('Origin', 'https://atacante.example').send({ credential: googleToken() });
      expect(errorReason(foreign)).toBe('untrusted_origin');
    });
  });

  describe('cuenta nueva', () => {
    it('sin los datos del registro responde 409 con lo que sabe Google, sin crear nada', async () => {
      const email = uniqueEmail('nueva');
      const credential = googleToken({ email: email.toUpperCase(), picture: PICTURE });
      for (const partial of [{}, { intent: 'buscar' }, { acceptedTermsVersion: '2026-12-22' }]) {
        const res = await google({ credential, ...partial });
        expect(res.status).toBe(409);
        expect((res.body as { error: object }).error).toMatchObject({ code: 'google_signup_required', details: { email, name: 'Maja Keller', picture: PICTURE } });
      }
      expect(await t.prisma.user.count({ where: { email } })).toBe(0);
    });

    it('crea un anunciante con el correo confirmado, sin contraseña, con foto y con sesión', async () => {
      const email = uniqueEmail('anunciante');
      const res = await google({
        credential: googleToken({ email, picture: PICTURE }), name: 'Inmobiliaria Keller', intent: 'publicar', profile: 'inmobiliaria',
        region: 'Zürich', language: 'de-CH', phone: '+41 79 123 45 67', acceptedTermsVersion: '2026-12-22',
      });

      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({
        email, name: 'Inmobiliaria Keller', role: 'ADVERTISER', region: 'Zürich', language: 'de-CH', phone: '+41791234567', emailVerified: true, hasPassword: false,
      });
      expect(res.body.user.avatarUrl).toContain(`/avatars/${res.body.user.id}/`);
      expect(res.body.user.avatarUrl).not.toContain(email.split('@')[0]);
      expect(download.mock.calls[0][0]).toBe('https://lh3.googleusercontent.com/a/foto=s512-c');
      expect(JSON.stringify(res.body)).not.toMatch(/googleSub|passwordHash/);

      const stored = await t.prisma.user.findUniqueOrThrow({ where: { email }, include: { advertiser: true, termsAcceptances: true } });
      expect(stored).toMatchObject({ passwordHash: null, advertiser: { kind: 'agency', contactEmail: email }, termsAcceptances: [{ version: '2026-12-22' }] });
      expect((await client(t).post('/auth/refresh').set(refreshCookieHeader(cookie(res, 'nido_refresh')!))).status).toBe(200);
      // Sin contraseña no se puede entrar por el formulario.
      expect((await client(t).post('/auth/login').send({ email, password: strongPassword() })).status).toBe(401);
    });

    it('usa el nombre de Google recortado a 120, o el correo si no lo da', async () => {
      const long = await google({ credential: googleToken({ name: 'N'.repeat(200) }), ...SIGNUP });
      expect(long.body.user.name).toBe('N'.repeat(120));
      const email = uniqueEmail('sin-nombre');
      const unnamed = await google({ credential: googleToken({ email, name: undefined }), ...SIGNUP });
      expect(unnamed.status).toBe(201);
      expect(unnamed.body.user).toMatchObject({ name: email, language: 'es', avatarUrl: null });
    });

    it.each([
      ['la descarga falla', async () => { throw new Error('sin red'); }],
      ['Google responde 404', async () => new Response(null, { status: 404 })],
      ['no es una imagen', async () => new Response('<html></html>')],
      ['pesa más de 5 MB', async () => new Response(new Uint8Array(5 * 1024 * 1024 + 1).fill(0xff))],
    ])('crea la cuenta sin foto si %s', async (_case, answer) => {
      download.mockImplementation(answer);
      const res = await google({ credential: googleToken({ picture: PICTURE }), ...SIGNUP });
      expect(res.status).toBe(201);
      expect(res.body.user.avatarUrl).toBeNull();
    });

    it('no descarga fotos que no estén en los servidores de Google', async () => {
      const res = await google({ credential: googleToken({ picture: 'http://169.254.169.254/latest' }), ...SIGNUP });
      expect(res.status).toBe(201);
      expect(download).not.toHaveBeenCalled();
    });

    it('un doble clic crea una sola cuenta y las dos peticiones entran', async () => {
      const email = uniqueEmail('doble');
      const credential = googleToken({ email });
      const both = await Promise.all([google({ credential, ...SIGNUP }), google({ credential, ...SIGNUP })]);
      expect(both.map((res) => res.status).sort()).toEqual([200, 201]);
      expect(await t.prisma.user.count({ where: { email } })).toBe(1);
    });
  });

  describe('cuenta existente', () => {
    it('entra con la cuenta vinculada aunque el correo de Google haya cambiado, y no vuelve a importar la foto', async () => {
      const sub = randomUUID();
      const created = await google({ credential: googleToken({ sub, picture: PICTURE }), ...SIGNUP });
      const auth = bearer(created.body.accessToken);
      expect((await client(t).delete('/users/me/avatar').set(auth)).body.avatarUrl).toBeNull();
      download.mockClear();

      const again = await google({ credential: googleToken({ sub, email: uniqueEmail('cambiado'), picture: PICTURE }), name: 'Otro Nombre', ...SIGNUP });
      expect(again.status).toBe(200);
      expect(again.body.user).toMatchObject({ id: created.body.user.id, email: created.body.user.email, name: 'Maja Keller', avatarUrl: null });
      expect(download).not.toHaveBeenCalled();
      await eventually(async () => expect((await events(created.body.user.id)).filter(({ event, detail }) => event === 'login_success' && detail === 'google')).toHaveLength(2));
    });

    it('vincula una cuenta con el correo confirmado y conserva su contraseña y sus sesiones', async () => {
      const user = await register(t);
      await t.prisma.user.update({ where: { id: user.userId }, data: { emailVerifiedAt: new Date() } });

      const res = await google({ credential: googleToken({ email: user.email, picture: PICTURE }) });
      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({ id: user.userId, name: 'Laura Meier', hasPassword: true, avatarUrl: expect.any(String) });
      expect((await client(t).get('/auth/me').set(bearer(user.accessToken))).status).toBe(200);
      await login(t, user);
      await eventually(async () => expect((await events(user.userId)).filter(({ event }) => event === 'google_linked')).toHaveLength(1));
    });

    it('si nadie había confirmado el correo, quien creó la cuenta pierde el acceso', async () => {
      const squatter = await register(t);
      const res = await google({ credential: googleToken({ email: squatter.email }) });

      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({ id: squatter.userId, emailVerified: true, hasPassword: false });
      expect((await client(t).get('/auth/me').set(bearer(squatter.accessToken))).status).toBe(401);
      expect((await client(t).post('/auth/refresh').set(refreshCookieHeader(squatter.refreshToken))).status).toBe(401);
      expect((await client(t).post('/auth/login').send({ email: squatter.email, password: squatter.password })).status).toBe(401);
      expect((await client(t).get('/auth/me').set(bearer(res.body.accessToken))).status).toBe(200);
    });

    it('no cambia de dueño una cuenta vinculada a otra cuenta de Google', async () => {
      const email = uniqueEmail('vinculada');
      await google({ credential: googleToken({ email }), ...SIGNUP });
      const other = await google({ credential: googleToken({ email }), ...SIGNUP });
      expect(other.status).toBe(409);
      expect(errorCode(other)).toBe('google_account_mismatch');
    });

    it('un administrador entra siempre con contraseña y no queda vinculado', async () => {
      const admin = await createAdmin(t.prisma);
      const res = await google({ credential: googleToken({ email: admin.email }), ...SIGNUP });
      expect(res.status).toBe(403);
      expect(errorReason(res)).toBe('google_admin_not_allowed');
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).googleSub).toBeNull();
    });

    it('una cuenta bloqueada no entra ni se vincula', async () => {
      const user = await register(t);
      await t.prisma.user.update({ where: { id: user.userId }, data: { blockedAt: new Date() } });
      const res = await google({ credential: googleToken({ email: user.email }) });
      expect(res.status).toBe(403);
      expect(errorReason(res)).toBe('account_blocked');
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: user.userId } })).googleSub).toBeNull();
    });

    it('una cuenta de Google puede elegir contraseña con el enlace de recuperación', async () => {
      const email = uniqueEmail('elige');
      const created = await google({ credential: googleToken({ email }), ...SIGNUP });
      const auth = bearer(created.body.accessToken);
      expect((await client(t).post('/auth/password').set(auth).send({ currentPassword: 'cualquiera', newPassword: strongPassword() })).status).toBe(401);
      expect((await client(t).delete('/users/me').set(auth).send({ password: 'cualquiera' })).status).toBe(401);

      await client(t).post('/auth/password/forgot').send({ email });
      const [mail] = await t.mailer.waitFor(email);
      const password = strongPassword();
      expect((await client(t).post('/auth/password/reset').send({ token: /#token=([\w-]+)/.exec(mail.text)![1], newPassword: password })).status).toBe(204);
      const session = await client(t).post('/auth/login').send({ email, password });
      expect(session.body.user.hasPassword).toBe(true);
    });
  });

  it('tiene el mismo límite de peticiones que el acceso con contraseña', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await google({ credential: 'a.b.c' })).status);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses[10]).toBe(429);
  });
});
