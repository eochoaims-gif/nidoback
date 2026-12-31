import { bearer, client, cookie, cookieAttributes, errorCode, errorReason, login, refreshCookieHeader, register, strongPassword } from './support/api';
import { createTestApp, resetDatabase, type TestApp } from './support/test-app';

describe('Autenticación y sesiones (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  describe('registro e inicio de sesión', () => {
    it('registra, deja las cookies seguras y devuelve el perfil sin datos sensibles', async () => {
      const res = await client(t).post('/auth/register').send({ name: 'Laura Meier', email: 'Laura.Meier@E2E.nido.test', password: strongPassword(), intent: 'buscar' });

      expect(res.status).toBe(201);
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.user).toMatchObject({ email: 'laura.meier@e2e.nido.test', role: expect.any(String) });
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|tokenVersion|failedLoginCount/);

      const refresh = cookieAttributes(res, 'nido_refresh');
      expect(refresh).toMatch(/HttpOnly/i);
      expect(refresh).toMatch(/SameSite=Strict/i);
      expect(refresh).toMatch(/Path=\/api\/v1\/auth/i);
      expect(cookie(res, 'nido_auth')).toBeTruthy();

      const me = await client(t).get('/auth/me').set(bearer(res.body.accessToken));
      expect(me.status).toBe(200);
      expect(me.body.email).toBe('laura.meier@e2e.nido.test');
    });

    it('no admite dos cuentas con el mismo correo (sin distinguir mayúsculas)', async () => {
      const first = await register(t);
      const res = await client(t).post('/auth/register').send({ name: 'Otra Persona', email: first.email.toUpperCase(), password: strongPassword(), intent: 'buscar' });
      expect(res.status).toBe(409);
    });

    it('rechaza datos no permitidos o desconocidos', async () => {
      const res = await client(t).post('/auth/register').send({ name: 'X', email: 'no-es-correo', password: 'corta', intent: 'buscar', role: 'ADMIN' });
      expect(res.status).toBe(400);
      expect(errorCode(res)).toBe('validation_error');
    });

    it('responde igual a una contraseña incorrecta y a un correo inexistente', async () => {
      const user = await register(t);
      const wrongPassword = await client(t).post('/auth/login').send({ email: user.email, password: strongPassword() });
      const unknownEmail = await client(t).post('/auth/login').send({ email: 'nadie@e2e.nido.test', password: strongPassword() });

      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(wrongPassword.body).toEqual(unknownEmail.body);
      expect(errorReason(wrongPassword)).toBe('invalid_credentials');
    });

    it('exige token en las rutas privadas', async () => {
      expect((await client(t).get('/auth/me')).status).toBe(401);
      expect((await client(t).get('/auth/me').set(bearer('no.es.un.jwt'))).status).toBe(401);
    });
  });

  describe('idioma de la cuenta', () => {
    it('acepta fr al registrarse y envía los correos en francés', async () => {
      const email = 'claire.dubois@e2e.nido.test';
      const res = await client(t).post('/auth/register').send({ name: 'Claire Dubois', email, password: strongPassword(), intent: 'buscar', language: 'fr' });
      expect(res.status).toBe(201);
      expect(res.body.user.language).toBe('fr');

      await client(t).post('/auth/password/forgot').send({ email });
      const [mail] = await t.mailer.waitFor(email);
      expect(mail.subject).toBe('Réinitialisez votre mot de passe Nido');
      expect(mail.text).toContain('/fr/restablecer-contrasena#token=');
    });

    it('acepta it al registrarse y envía los correos en italiano', async () => {
      const email = 'chiara.bernasconi@e2e.nido.test';
      const res = await client(t).post('/auth/register').send({ name: 'Chiara Bernasconi', email, password: strongPassword(), intent: 'buscar', language: 'it' });
      expect(res.status).toBe(201);
      expect(res.body.user.language).toBe('it');

      await client(t).post('/auth/password/forgot').send({ email });
      const [mail] = await t.mailer.waitFor(email);
      expect(mail.subject).toBe('Reimposti la sua password Nido');
      expect(mail.text).toContain('/it/restablecer-contrasena#token=');
    });

    it('permite cambiar entre los cinco idiomas y rechaza otros', async () => {
      const session = await register(t);
      for (const language of ['fr', 'it', 'de-CH', 'en', 'es']) {
        const res = await client(t).patch('/users/me').set(bearer(session.accessToken)).send({ language });
        expect(res.status).toBe(200);
        expect(res.body.language).toBe(language);
      }
      // Romanche, italiano regional y mayúsculas: no son códigos de la web.
      for (const language of ['rm', 'it-CH', 'IT']) {
        expect((await client(t).patch('/users/me').set(bearer(session.accessToken)).send({ language })).status).toBe(400);
      }
      expect((await client(t).get('/users/me').set(bearer(session.accessToken))).body.language).toBe('es');
    });
  });

  describe('refresh token', () => {
    it('rota el token y, si se reutiliza uno antiguo, revoca toda la familia', async () => {
      const session = await register(t);

      const rotated = await client(t).post('/auth/refresh').set(refreshCookieHeader(session.refreshToken));
      expect(rotated.status).toBe(200);
      expect(rotated.body.accessToken).toEqual(expect.any(String));
      const next = cookie(rotated, 'nido_refresh')!;
      expect(next).toBeTruthy();
      expect(next).not.toBe(session.refreshToken);

      const reused = await client(t).post('/auth/refresh').set(refreshCookieHeader(session.refreshToken));
      expect(reused.status).toBe(401);
      // El token legítimo más reciente también queda revocado (posible robo).
      expect((await client(t).post('/auth/refresh').set(refreshCookieHeader(next))).status).toBe(401);
    });

    it('rechaza las rutas con cookie desde otro origen (CSRF)', async () => {
      const session = await register(t);
      const foreign = await client(t).raw.post('/api/v1/auth/refresh').set('Origin', 'https://atacante.example').set(refreshCookieHeader(session.refreshToken));
      expect(foreign.status).toBe(403);
      expect(errorReason(foreign)).toBe('untrusted_origin');
      // Sin `Origin` no es un navegador (los navegadores lo envían siempre en un POST entre sitios): se admite.
      const nonBrowser = await client(t).raw.post('/api/v1/auth/refresh').set(refreshCookieHeader(session.refreshToken));
      expect(nonBrowser.status).toBe(200);
    });

    it('logout invalida el refresh token y borra las cookies', async () => {
      const session = await register(t);
      const res = await client(t).post('/auth/logout').set(refreshCookieHeader(session.refreshToken));
      expect(res.status).toBe(204);
      expect(cookie(res, 'nido_refresh')).toBe('');
      expect((await client(t).post('/auth/refresh').set(refreshCookieHeader(session.refreshToken))).status).toBe(401);
    });
  });

  describe('cambio de contraseña', () => {
    it('aplica la política de contraseñas', async () => {
      const session = await register(t, { name: 'Laura Meier' });
      const res = await client(t).post('/auth/password').set(bearer(session.accessToken)).send({ currentPassword: session.password, newPassword: 'LauraMeier2026' });
      expect(res.status).toBe(400);
      expect(errorCode(res)).toBe('weak_password');
    });

    it('cierra todas las sesiones: el access token anterior deja de valer al instante', async () => {
      const session = await register(t);
      const newPassword = strongPassword();
      const res = await client(t).post('/auth/password').set(bearer(session.accessToken)).send({ currentPassword: session.password, newPassword });
      expect(res.status).toBe(204);

      const stale = await client(t).get('/auth/me').set(bearer(session.accessToken));
      expect(stale.status).toBe(401);
      expect(errorReason(stale)).toBe('session_revoked');
      expect((await client(t).post('/auth/refresh').set(refreshCookieHeader(session.refreshToken))).status).toBe(401);
      await expect(login(t, { email: session.email, password: newPassword })).resolves.toMatchObject({ userId: session.userId });
    });
  });

  describe('recuperación de contraseña', () => {
    it('responde 202 exista o no la cuenta, y solo envía correo si existe', async () => {
      const unknown = await client(t).post('/auth/password/forgot').send({ email: 'fantasma@e2e.nido.test' });
      expect(unknown.status).toBe(202);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(t.mailer.to('fantasma@e2e.nido.test')).toHaveLength(0);
    });

    it('restablece con el enlace del correo, una sola vez, y revoca las sesiones', async () => {
      const session = await register(t);
      expect((await client(t).post('/auth/password/forgot').send({ email: session.email })).status).toBe(202);

      const [mail] = await t.mailer.waitFor(session.email);
      const token = /#token=([A-Za-z0-9_-]{43})/.exec(mail.text)?.[1];
      expect(token).toBeDefined();

      const newPassword = strongPassword();
      const reset = await client(t).post('/auth/password/reset').send({ token, newPassword });
      expect(reset.status).toBe(204);

      const reused = await client(t).post('/auth/password/reset').send({ token, newPassword: strongPassword() });
      expect(reused.status).toBe(400);
      expect(errorCode(reused)).toBe('invalid_reset_token');

      expect((await client(t).get('/auth/me').set(bearer(session.accessToken))).status).toBe(401);
      expect((await client(t).post('/auth/login').send({ email: session.email, password: session.password })).status).toBe(401);
      await expect(login(t, { email: session.email, password: newPassword })).resolves.toBeDefined();
      // Aviso de "contraseña cambiada" al titular.
      await t.mailer.waitFor(session.email, 2);
    });
  });
});
