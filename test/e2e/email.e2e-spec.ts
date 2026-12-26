import { randomUUID } from 'node:crypto';
import { MailQueue, RETRY_DELAYS_MS } from '../../src/modules/mail/mail-queue.service';
import { PermanentMailError } from '../../src/modules/mail/mailer';
import { FAKE_SIGNATURE_HEADER, type FakePaymentProvider } from '../../src/modules/payments/fake-payment.provider';
import { PaymentProvider } from '../../src/modules/payments/payment-provider';
import { OutboxRelay } from '../../src/modules/outbox/outbox.relay';
import { bearer, client, errorCode, errorReason, register, type Session, strongPassword } from './support/api';
import { adminSession, expectStatus, listingInReview, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const MINUTE_MS = 60_000;

describe('Correo: cola, verificación y avisos (e2e)', () => {
  let t: TestApp;
  let queue: MailQueue;
  let admin: Session;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    queue = t.app.get(MailQueue);
    admin = await adminSession(t, await createAdmin(t.prisma));
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    t.throttler.reset();
    await t.prisma.emailJob.deleteMany();
    t.mailer.sent.length = 0;
    t.mailer.failures.length = 0;
    t.mailer.enabled = true;
  });

  const jobs = (userId: string) => t.prisma.emailJob.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  const settings = async (session: Session) => (await expectStatus(client(t).get('/users/me/email').set(bearer(session.accessToken)), 200)).body;
  const resend = (session: Session) => client(t).post('/users/me/email/verification').set(bearer(session.accessToken));
  const verify = (token: string) => client(t).post('/auth/email/verify').send({ token });
  const tokenIn = (text: string) => /#token=([\w.-]+)/.exec(text)![1];
  const setVerified = (session: Session) => t.prisma.user.update({ where: { id: session.userId }, data: { emailVerifiedAt: new Date() } });
  /** Cuenta con el correo pendiente en la cola, sin que el envío automático se adelante a la prueba. */
  const withPendingJob = async (data: object = {}) => {
    t.mailer.enabled = false;
    const session = await register(t);
    t.mailer.enabled = true;
    const job = await t.prisma.emailJob.create({
      data: { userId: session.userId, kind: 'email_verification', driver: 'memory', expiresAt: new Date(Date.now() + 60 * MINUTE_MS), ...data },
    });
    return { session, job };
  };
  const jobNow = (id: string) => t.prisma.emailJob.findUniqueOrThrow({ where: { id } });

  describe('con el envío apagado', () => {
    beforeEach(() => { t.mailer.enabled = false; });

    it('no encola nada, no ofrece la verificación y al encenderlo no salen correos atrasados', async () => {
      const session = await register(t);
      expect(await settings(session)).toEqual({
        address: session.email, verified: false, sendingEnabled: false, preferences: { properties: true, verification: true },
      });
      const res = await resend(session);
      expect(res.status).toBe(409);
      expect(errorCode(res)).toBe('email_disabled');
      expect(await jobs(session.userId)).toHaveLength(0);

      t.mailer.enabled = true;
      await queue.drain();
      expect(t.mailer.to(session.email)).toHaveLength(0);
    });
  });

  describe('verificación', () => {
    it('envía el enlace al registrarse; abrirlo dos veces no es un error', async () => {
      const session = await register(t);
      const [mail] = await t.mailer.waitFor(session.email);
      expect(mail.html).toContain('<html lang="es">');
      expect(mail.text).toContain('/es/confirmar-correo#token=');
      const token = tokenIn(mail.text);

      const me = () => client(t).get('/users/me').set(bearer(session.accessToken));
      expect((await me()).body.emailVerified).toBe(false);
      await expectStatus(verify(token), 204);
      const { emailVerifiedAt } = await t.prisma.user.findUniqueOrThrow({ where: { id: session.userId } });
      await expectStatus(verify(token), 204);
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: session.userId } })).emailVerifiedAt).toEqual(emailVerifiedAt);
      expect((await me()).body.emailVerified).toBe(true);
      expect(errorCode(await resend(session))).toBe('email_already_verified');
    });

    it('la cola no guarda la dirección ni el enlace', async () => {
      const session = await register(t);
      const [mail] = await t.mailer.waitFor(session.email);
      const stored = JSON.stringify(await jobs(session.userId));
      expect(stored).not.toContain(session.email);
      expect(stored).not.toContain(tokenIn(mail.text));
    });

    it('rechaza tokens manipulados, de sesión, de otra dirección o de una cuenta borrada', async () => {
      const session = await register(t);
      const token = tokenIn((await t.mailer.waitFor(session.email))[0].text);
      const [head, body, signature] = token.split('.');
      const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), sub: randomUUID() })).toString('base64url');
      for (const bad of [`${head}.${forged}.${signature}`, session.accessToken]) {
        const res = await verify(bad);
        expect(res.status).toBe(400);
        expect(errorCode(res)).toBe('invalid_verification_token');
      }
      expect((await verify('no-es-un-token')).status).toBe(400);
      // Y al revés: el enlace no abre una sesión.
      expect((await client(t).get('/users/me').set(bearer(token))).status).toBe(401);

      await t.prisma.user.update({ where: { id: session.userId }, data: { email: `otra.${session.email}` } });
      expect((await verify(token)).status).toBe(400);
      await t.prisma.user.delete({ where: { id: session.userId } });
      expect((await verify(token)).status).toBe(400);
    });

    it('limita los reenvíos: uno por minuto, también a la vez, y cinco al día', async () => {
      const { session } = await withPendingJob({ createdAt: new Date(Date.now() - 2 * MINUTE_MS), status: 'sent' });
      const both = await Promise.all([resend(session), resend(session)]);
      expect(both.map(({ status }) => status).sort()).toEqual([202, 429]);
      expect(errorReason(both.find(({ status }) => status === 429)!)).toBe('email_recently_sent');

      await t.prisma.emailJob.updateMany({ where: { userId: session.userId }, data: { createdAt: new Date(Date.now() - 2 * MINUTE_MS) } });
      for (let i = 0; i < 3; i += 1) {
        await expectStatus(resend(session), 202);
        await t.prisma.emailJob.updateMany({ where: { userId: session.userId }, data: { createdAt: new Date(Date.now() - 2 * MINUTE_MS) } });
      }
      t.throttler.reset();
      expect((await resend(session)).status).toBe(429);
    });

    it('restablecer la contraseña con el enlace del correo verifica la dirección; con el de un administrador, no', async () => {
      const recover = async (emailed: boolean) => {
        const session = await register(t);
        await t.mailer.waitFor(session.email);
        await expectStatus(client(t).post('/auth/password/forgot').send({ email: session.email }), 202);
        const mails = await t.mailer.waitFor(session.email, 2);
        const token = tokenIn(mails.find(({ text }) => text.includes('restablecer-contrasena'))!.text);
        await t.prisma.passwordResetToken.updateMany({ where: { userId: session.userId }, data: { emailed } });
        await expectStatus(client(t).post('/auth/password/reset').send({ token, newPassword: strongPassword() }), 204);
        return (await t.prisma.user.findUniqueOrThrow({ where: { id: session.userId } })).emailVerifiedAt;
      };
      expect(await recover(true)).toBeInstanceOf(Date);
      expect(await recover(false)).toBeNull();
    });

    it('los datos del correo exigen sesión', async () => {
      expect((await client(t).get('/users/me/email')).status).toBe(401);
      expect((await client(t).patch('/users/me/email/preferences').send({ properties: false })).status).toBe(401);
      expect((await client(t).post('/users/me/email/verification')).status).toBe(401);
    });
  });

  describe('cola', () => {
    it('reintenta un fallo pasajero más tarde y conserva la clave de idempotencia', async () => {
      const { session, job } = await withPendingJob();
      t.mailer.failures.push(new Error('proveedor caído'));
      await queue.drain();
      const failed = await jobNow(job.id);
      expect(failed).toMatchObject({ status: 'pending', attempts: 1, lastError: 'proveedor caído', lockedUntil: null });
      expect(failed.availableAt.getTime()).toBeGreaterThan(Date.now() + RETRY_DELAYS_MS[0] / 2);

      await queue.drain();
      expect(t.mailer.to(session.email)).toHaveLength(0); // todavía no toca

      await t.prisma.emailJob.update({ where: { id: job.id }, data: { availableAt: new Date(0) } });
      await queue.drain();
      expect(t.mailer.to(session.email)).toEqual([expect.objectContaining({ idempotencyKey: job.id })]);
      expect(await jobNow(job.id)).toMatchObject({ status: 'sent', attempts: 2 });
    });

    it('se rinde al agotar los intentos y no insiste si el proveedor lo rechaza', async () => {
      const exhausted = await withPendingJob({ attempts: RETRY_DELAYS_MS.length });
      t.mailer.failures.push(new Error('sigue caído'));
      await queue.drain();
      expect(await jobNow(exhausted.job.id)).toMatchObject({ status: 'failed', lastError: 'sigue caído' });

      const rejected = await withPendingJob();
      t.mailer.failures.push(new PermanentMailError('dirección no válida'));
      await queue.drain();
      expect(await jobNow(rejected.job.id)).toMatchObject({ status: 'failed', attempts: 1 });
    });

    it('no envía lo caducado, lo de otro entorno, lo reservado ni a cuentas bloqueadas', async () => {
      const expired = await withPendingJob({ expiresAt: new Date(Date.now() - 1000) });
      const other = await withPendingJob({ driver: 'otro' });
      const locked = await withPendingJob({ lockedUntil: new Date(Date.now() + 5 * MINUTE_MS) });
      const blocked = await withPendingJob();
      await t.prisma.user.update({ where: { id: blocked.session.userId }, data: { blockedAt: new Date() } });
      await queue.drain();
      expect(t.mailer.sent).toHaveLength(0);
      expect((await jobNow(expired.job.id)).status).toBe('skipped');
      expect((await jobNow(blocked.job.id)).status).toBe('skipped');
      expect((await jobNow(other.job.id)).attempts).toBe(0);
      expect((await jobNow(locked.job.id)).attempts).toBe(0);
    });

    it('un fallo no detiene a los demás, y vacía más de un lote', async () => {
      for (let i = 0; i < 7; i += 1) await withPendingJob();
      t.mailer.failures.push(new Error('uno falla'));
      await queue.drain();
      expect(t.mailer.sent).toHaveLength(6);
    });

    it('purga lo antiguo y conserva lo reciente', async () => {
      const old = await withPendingJob({ status: 'sent', expiresAt: new Date(Date.now() - 31 * 24 * 60 * MINUTE_MS) });
      const recent = await withPendingJob({ status: 'sent' });
      await queue.purge();
      expect(await jobs(old.session.userId)).toHaveLength(0);
      expect(await jobs(recent.session.userId)).toHaveLength(1);
    });

    it('borrar la cuenta borra sus correos pendientes', async () => {
      const { session } = await withPendingJob({ availableAt: new Date(Date.now() + 60 * MINUTE_MS) });
      await expectStatus(client(t).delete('/users/me').set(bearer(session.accessToken)).send({ password: session.password }), 204);
      expect(await jobs(session.userId)).toHaveLength(0);
    });
  });

  describe('avisos y compras', () => {
    let owner: Session;

    beforeAll(async () => {
      t.throttler.reset();
      t.mailer.enabled = false;
      owner = await verifiedAdvertiser(t, admin, 'business');
      await t.app.get(OutboxRelay).drain();
    });
    beforeEach(() => t.prisma.user.update({ where: { id: owner.userId }, data: { emailVerifiedAt: null, emailOptOut: [] } }));

    /** Aprueba un anuncio y espera a que exista el aviso en la bandeja. */
    const approve = async (title: string) => {
      // Enviado antes de encender los correos: así también cubre a quien no ha confirmado el suyo.
      t.mailer.enabled = false;
      const id = await listingInReview(t, owner, { title });
      t.mailer.enabled = true;
      await expectStatus(client(t).post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'approve' }), [200, 201]);
      const deadline = Date.now() + 8_000;
      while (!(await t.prisma.notification.count({ where: { userId: owner.userId, propertyId: id, type: 'property_accepted' } }))) {
        if (Date.now() > deadline) throw new Error('No llegó el aviso.');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      await queue.drain();
      return id;
    };
    const setPreferences = (body: object) => client(t).patch('/users/me/email/preferences').set(bearer(owner.accessToken)).send(body);

    it('avisa por correo de un anuncio aprobado, una sola vez', async () => {
      await setVerified(owner);
      await approve('Casa <con> jardín');
      const [mail] = await t.mailer.waitFor(owner.email);
      expect(mail.text).toContain('Casa <con> jardín');
      expect(mail.html).toContain('Casa &lt;con&gt; jardín');
      expect(mail.text).toContain('/es/dashboard/notificaciones');
      await queue.drain();
      expect(t.mailer.to(owner.email)).toHaveLength(1);
    });

    it('sin verificar la dirección, el aviso solo queda en la bandeja', async () => {
      await approve('Casa sin correo verificado');
      expect(await jobs(owner.userId)).toHaveLength(0);
    });

    it('respeta las preferencias, que se cambian de una en una', async () => {
      await setVerified(owner);
      expect((await expectStatus(setPreferences({ properties: false }), 200)).body.preferences).toEqual({ properties: false, verification: true });
      expect((await expectStatus(setPreferences({ verification: false }), 200)).body.preferences).toEqual({ properties: false, verification: false });
      expect((await expectStatus(setPreferences({ verification: true }), 200)).body.preferences).toEqual({ properties: false, verification: true });
      expect((await setPreferences({ properties: 'no' })).status).toBe(400);
      expect((await setPreferences({ billing: false })).status).toBe(400);
      await approve('Casa sin avisos');
      expect(await jobs(owner.userId)).toHaveLength(0);
    });

    it('si se desactiva con el aviso ya en la cola, no se envía', async () => {
      await setVerified(owner);
      const notification = await t.prisma.notification.findFirstOrThrow({ where: { userId: owner.userId, type: 'property_accepted' } });
      const job = await t.prisma.emailJob.create({
        data: { userId: owner.userId, kind: 'notification', refId: notification.id, driver: 'memory', expiresAt: new Date(Date.now() + MINUTE_MS) },
      });
      await t.prisma.user.update({ where: { id: owner.userId }, data: { emailOptOut: ['properties'] } });
      await queue.drain();
      expect(await jobNow(job.id)).toMatchObject({ status: 'skipped' });
    });

    describe('confirmar el correo para enviar a revisión', () => {
      const status = (id: string, value: string) => client(t).post(`/advertiser/properties/${id}/status`).set(bearer(owner.accessToken)).send({ status: value });
      /** Borrador completo, listo para enviar. */
      const readyDraft = async () => {
        t.mailer.enabled = false;
        const id = await listingInReview(t, owner, { title: 'Casa lista para enviar' });
        await expectStatus(status(id, 'draft'), 200);
        t.mailer.enabled = true;
        return id;
      };

      it('sin confirmar no se envía, el anuncio sigue en borrador y se puede editar; al confirmar, sí', async () => {
        const id = await readyDraft();
        const res = await status(id, 'in_review');
        expect(res.status).toBe(403);
        expect(errorReason(res)).toBe('email_verification_required');
        expect((await t.prisma.property.findUniqueOrThrow({ where: { id } })).status).toBe('draft');
        await expectStatus(client(t).patch(`/advertiser/properties/${id}`).set(bearer(owner.accessToken)).send({ title: 'Casa editada sin confirmar' }), 200);

        await setVerified(owner);
        await expectStatus(status(id, 'in_review'), 200);
      });

      it('no se exige con el envío apagado', async () => {
        const id = await readyDraft();
        t.mailer.enabled = false;
        await expectStatus(status(id, 'in_review'), 200);
      });

      it('lo que ya estaba en revisión o publicado no se bloquea: se aprueba, se pausa y se reactiva', async () => {
        const id = await approve('Casa anterior a la regla');
        await expectStatus(status(id, 'paused'), 200);
        await expectStatus(status(id, 'published'), 200);
      });

      it('la verificación de anunciante se comprueba antes', async () => {
        const id = await readyDraft();
        await t.prisma.advertiserProfile.update({ where: { userId: owner.userId }, data: { verificationStatus: 'in_review' } });
        expect(errorReason(await status(id, 'in_review'))).toBe('verification_required');
        await t.prisma.advertiserProfile.update({ where: { userId: owner.userId }, data: { verificationStatus: 'approved' } });
      });
    });

    it('avisa a administración de un anuncio por revisar en su propia página', async () => {
      await t.prisma.user.update({ where: { id: admin.userId }, data: { emailVerifiedAt: new Date() } });
      await setVerified(owner);
      await listingInReview(t, owner, { title: 'Casa por revisar' });
      const [mail] = await t.mailer.waitFor(admin.email, 1, 8_000);
      expect(mail.text).toContain('/es/admin/propiedades');
      await t.prisma.user.update({ where: { id: admin.userId }, data: { emailVerifiedAt: null } });
    });

    it('confirma el pago y la devolución una vez cada uno, aunque el proveedor repita y sin verificar el correo', async () => {
      const provider = t.app.get<FakePaymentProvider>(PaymentProvider);
      await t.prisma.service.create({
        data: { id: 'extra', kind: 'extra_listing', priceCHF: 29, durationDays: 30, active: true, sortOrder: 1, content: { es: { name: 'Plaza', description: '' }, fr: { name: 'Place', description: '' } } },
      });
      await t.prisma.user.update({ where: { id: owner.userId }, data: { language: 'fr' } });
      const created = await expectStatus(client(t).post('/me/orders').set(bearer(owner.accessToken)).send({ serviceId: 'extra', expectedPriceCHF: 29 }), 201);
      const send = (type: string, amountRappen: number, eventId = randomUUID()) => {
        const raw = JSON.stringify({ eventId, type, orderId: created.body.id, amountRappen, currency: 'CHF' });
        return expectStatus(client(t).raw.post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set(FAKE_SIGNATURE_HEADER, provider.sign(raw)).send(raw), 204);
      };
      const eventId = randomUUID();
      await send('paid', 2900, eventId);
      await send('paid', 2900, eventId);
      await send('paid', 2900);
      const [paid] = await t.mailer.waitFor(owner.email);
      expect(paid.subject).toContain(`n° ${created.body.number}`);
      expect(paid.text).toContain('CHF 29.00');
      expect(paid.text).toContain('«Place»');
      expect(paid.text).toContain('/fr/dashboard/compras');

      await send('refunded', 2900);
      const mails = await t.mailer.waitFor(owner.email, 2);
      expect(mails[1].subject).toContain('Remboursement');
      await queue.drain();
      expect(t.mailer.to(owner.email)).toHaveLength(2);
    });
  });
});
