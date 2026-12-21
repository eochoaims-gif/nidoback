import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { OutboxRelay } from '../../src/modules/outbox/outbox.relay';
import { OutboxService } from '../../src/modules/outbox/outbox.service';
import { E2E_ORIGIN } from './setup/set-env';
import { API, bearer, client, type Session } from './support/api';
import { adminSession, expectStatus, listingInReview, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

type StreamEvent = { event: string; id?: string; data: Record<string, unknown> };

/** Cliente SSE mínimo sobre fetch (igual que el frontend: con Authorization). */
class StreamClient {
  readonly events: StreamEvent[] = [];
  private readonly controller = new AbortController();
  status = 0;

  private constructor() {}

  static async open(baseUrl: string, token: string | null, lastEventId?: string): Promise<StreamClient> {
    const client = new StreamClient();
    const headers: Record<string, string> = { Origin: E2E_ORIGIN, Accept: 'text/event-stream' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (lastEventId) headers['Last-Event-ID'] = lastEventId;
    const response = await fetch(`${baseUrl}${API}/me/notifications/stream`, { headers, signal: client.controller.signal });
    client.status = response.status;
    if (response.ok && response.body) void client.read(response.body);
    return client;
  }

  private async read(body: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const fields = Object.fromEntries(block.split('\n').filter((line) => line && !line.startsWith(':')).map((line) => {
            const colon = line.indexOf(':');
            return [line.slice(0, colon), line.slice(colon + 1).trimStart()];
          }));
          if (fields.event && fields.data) this.events.push({ event: fields.event, id: fields.id, data: JSON.parse(fields.data) });
        }
      }
    } catch { /* cerrado */ }
  }

  async waitFor(predicate: (event: StreamEvent) => boolean, timeoutMs = 4_000): Promise<StreamEvent> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.events.find(predicate);
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`Evento no recibido. Recibidos: ${JSON.stringify(this.events)}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  close(): void {
    this.controller.abort();
  }
}

const notificationOf = (event: StreamEvent) => event.data.notification as Record<string, unknown>;

describe('Notificaciones en tiempo real, outbox y Web Push (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let server: Server;
  let baseUrl: string;
  const streams: StreamClient[] = [];
  const open = async (token: string | null, lastEventId?: string) => {
    const stream = await StreamClient.open(baseUrl, token, lastEventId);
    streams.push(stream);
    return stream;
  };

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    server = (t.http as Server).listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => { streams.splice(0).forEach((stream) => stream.close()); });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await t.close();
  });

  it('el stream exige sesión y envía el contador al conectar', async () => {
    expect((await open(null)).status).toBe(401);
    const stream = await open(admin.accessToken);
    expect(stream.status).toBe(200);
    expect((await stream.waitFor((event) => event.event === 'sync')).data).toHaveProperty('unreadCount');
  });

  it('envío a revisión → aviso inmediato a cada admin; aprobación → aviso al anunciante y resuelto para todos los admins', async () => {
    const secondAdmin = await adminSession(t, await createAdmin(t.prisma));
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const adminStream = await open(admin.accessToken);
    const secondStream = await open(secondAdmin.accessToken);
    const advertiserStream = await open(advertiser.accessToken);
    await Promise.all([adminStream, secondStream, advertiserStream].map((stream) => stream.waitFor((event) => event.event === 'sync')));

    const id = await listingInReview(t, advertiser, { title: 'Ático en tiempo real' });
    for (const stream of [adminStream, secondStream]) {
      const submitted = await stream.waitFor((event) => event.event === 'notification' && notificationOf(event).propertyId === id);
      expect(notificationOf(submitted)).toMatchObject({ type: 'property_submitted', params: { propertyTitle: 'Ático en tiempo real' }, resolvedAt: null });
      expect(submitted.id).toBe(notificationOf(submitted).id);
    }
    const pendingBefore = (await expectStatus(client(t).get('/me/notifications/unread-count').set(bearer(secondAdmin.accessToken)), 200)).body.count as number;

    await expectStatus(client(t).post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'approve' }), [200, 201]);
    const accepted = await advertiserStream.waitFor((event) => event.event === 'notification');
    expect(notificationOf(accepted)).toMatchObject({ type: 'property_accepted', propertyId: id });
    expect(accepted.data.unreadCount).toBeGreaterThanOrEqual(1);

    // El otro administrador ya no tiene nada que hacer con ese anuncio.
    const resolved = await secondStream.waitFor((event) => event.event === 'resolved' && event.data.propertyId === id);
    expect(resolved.data.unreadCount).toBe(pendingBefore - 1);
    const row = await t.prisma.notification.findFirstOrThrow({ where: { userId: secondAdmin.userId, propertyId: id } });
    expect(row.resolvedAt).not.toBeNull();
    expect(row.readAt).not.toBeNull();
    const list = await expectStatus(client(t).get('/me/notifications').set(bearer(secondAdmin.accessToken)), 200);
    expect((list.body.items as Array<Record<string, unknown>>).find((item) => item.propertyId === id)?.resolvedAt).toEqual(expect.any(String));
  });

  it('retirar el anuncio de la revisión resuelve el aviso de administración', async () => {
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const id = await listingInReview(t, advertiser, { title: 'Retirado' });
    const adminStream = await open(admin.accessToken);
    await adminStream.waitFor((event) => event.event === 'sync');
    await expectStatus(client(t).post(`/advertiser/properties/${id}/status`).set(bearer(advertiser.accessToken)).send({ status: 'draft' }), 200);
    await adminStream.waitFor((event) => event.event === 'resolved' && event.data.propertyId === id);
    expect((await t.prisma.notification.findFirstOrThrow({ where: { userId: admin.userId, propertyId: id } })).resolvedAt).not.toBeNull();
  });

  it('al reconectar con Last-Event-ID reenvía lo creado durante la desconexión', async () => {
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const first = await listingInReview(t, advertiser, { title: 'Primero' });
    const relay = t.app.get(OutboxRelay);
    await relay.drain();
    const anchor = await t.prisma.notification.findFirstOrThrow({ where: { userId: admin.userId, propertyId: first } });
    const second = await listingInReview(t, advertiser, { title: 'Durante la desconexión' });
    await relay.drain();

    const stream = await open(admin.accessToken, anchor.id);
    const replayed = await stream.waitFor((event) => event.event === 'notification' && notificationOf(event).propertyId === second);
    expect(notificationOf(replayed).type).toBe('property_submitted');
    expect(stream.events.some((event) => event.event === 'notification' && notificationOf(event).propertyId === first)).toBe(false);
  });

  it('resumen al iniciar sesión: cuenta lo nuevo desde la última visita registrada', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const auth = bearer(advertiser.accessToken);
    const relay = t.app.get(OutboxRelay);
    await relay.drain();

    const initial = (await expectStatus(api.get('/me/notifications/summary').set(auth), 200)).body;
    expect(initial.seenAt).toBeNull();
    // Sin visita registrada cuenta todas las sin leer (aquí, la verificación aprobada).
    expect(initial.newSinceCount).toBe(initial.unreadCount);

    await expectStatus(api.post('/me/notifications/seen').set(auth), 200);
    expect((await expectStatus(api.get('/me/notifications/summary').set(auth), 200)).body.newSinceCount).toBe(0);

    const id = await listingInReview(t, advertiser, { title: 'Mientras no estaba' });
    await expectStatus(api.post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'reject', note: 'Faltan fotos' }), [200, 201]);
    await relay.drain();
    const later = (await expectStatus(api.get('/me/notifications/summary').set(auth), 200)).body;
    expect(later.newSinceCount).toBe(1);
    expect(later.latest).toMatchObject({ type: 'property_rejected', propertyId: id, params: { propertyTitle: 'Mientras no estaba', feedback: 'Faltan fotos' } });
    expect(later.seenAt).toEqual(expect.any(String));
  });

  it('outbox: un evento reprocesado no duplica avisos y un consumidor que falla se reintenta', async () => {
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const id = await listingInReview(t, advertiser, { title: 'Idempotente' });
    const relay = t.app.get(OutboxRelay);
    await relay.drain();
    const count = () => t.prisma.notification.count({ where: { propertyId: id, type: 'property_submitted' } });
    const before = await count();
    expect(before).toBeGreaterThan(0);

    // Simula una entrega repetida (p. ej. la instancia cayó antes de marcarlo como procesado).
    const event = await t.prisma.outboxEvent.findFirstOrThrow({ where: { type: 'property.submitted', payload: { path: ['propertyId'], equals: id } } });
    expect(event.processedAt).not.toBeNull();
    await t.prisma.outboxEvent.update({ where: { id: event.id }, data: { processedAt: null, lockedUntil: null } });
    await relay.drain();
    expect(await count()).toBe(before);

    // Consumidor que falla la primera vez.
    let calls = 0;
    const emitter = t.app.get(EventEmitter2);
    const flaky = () => { calls++; if (calls === 1) throw new Error('fallo transitorio'); };
    emitter.on('test.flaky', flaky);
    try {
      await t.app.get(OutboxService).enqueue(t.prisma, 'test.flaky', { ok: true });
      await relay.drain();
      let row = await t.prisma.outboxEvent.findFirstOrThrow({ where: { type: 'test.flaky' } });
      expect(row).toMatchObject({ processedAt: null, attempts: 1, lastError: 'fallo transitorio' });
      expect(row.availableAt.getTime()).toBeGreaterThan(Date.now());
      await t.prisma.outboxEvent.update({ where: { id: row.id }, data: { availableAt: new Date() } });
      await relay.drain();
      row = await t.prisma.outboxEvent.findFirstOrThrow({ where: { id: row.id } });
      expect(row.processedAt).not.toBeNull();
      expect(calls).toBe(2);
    } finally {
      emitter.off('test.flaky', flaky);
    }
  });

  it('Web Push: sin claves VAPID queda desactivado; las suscripciones solo admiten servicios de push conocidos', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const auth = bearer(advertiser.accessToken);
    expect((await expectStatus(api.get('/me/notifications/push/config').set(auth), 200)).body).toEqual({ enabled: false, publicKey: null });

    const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
    const ssrf = await api.post('/me/notifications/push/subscribe').set(auth).send({ endpoint: 'https://169.254.169.254/latest/meta-data', keys });
    expect(ssrf.status).toBe(400);

    const endpoint = 'https://fcm.googleapis.com/fcm/send/e2e-device-token';
    await expectStatus(api.post('/me/notifications/push/subscribe').set(auth).send({ endpoint, keys }), 204);
    await expectStatus(api.post('/me/notifications/push/subscribe').set(auth).send({ endpoint, keys }), 204);
    expect(await t.prisma.pushSubscription.count({ where: { userId: advertiser.userId, endpoint } })).toBe(1);
    await expectStatus(api.post('/me/notifications/push/unsubscribe').set(auth).send({ endpoint }), 204);
    expect(await t.prisma.pushSubscription.count({ where: { endpoint } })).toBe(0);
  });
});
