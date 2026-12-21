import { Controller, Get, Headers, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { NotificationsRealtime, type RealtimeMessage } from './notifications-realtime.service';
import { NotificationsService } from './notifications.service';

/** Mantiene viva la conexión a través de proxies que cortan conexiones inactivas. */
const HEARTBEAT_MS = 25_000;
/**
 * La conexión se cierra pasado este tiempo y el navegador reconecta con un token nuevo: así una
 * sesión revocada o caducada no sigue recibiendo avisos indefinidamente.
 */
const MAX_LIFETIME_MS = 15 * 60_000;
/** Espera que el navegador aplica antes de reconectar. */
const RETRY_MS = 3_000;

function format(message: RealtimeMessage): string {
  const id = 'id' in message ? `id: ${message.id}\n` : '';
  return `${id}event: ${message.event}\ndata: ${JSON.stringify(message.data)}\n\n`;
}

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('me/notifications')
export class NotificationsStreamController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly realtime: NotificationsRealtime,
  ) {}

  /**
   * Server-Sent Events: avisos en tiempo real de la cuenta. Eventos `notification`, `resolved` y
   * `sync` (contador al conectar). Con `Last-Event-ID` reenvía lo creado durante una desconexión.
   * Requiere `Authorization: Bearer` (el frontend lo abre con `fetch`, no con `EventSource`).
   */
  @Get('stream')
  @SkipThrottle()
  @ApiOperation({ summary: 'Stream de notificaciones en tiempo real (text/event-stream)' })
  async stream(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('last-event-id') lastEventId: string | undefined,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store, no-transform');
    response.setHeader('Connection', 'keep-alive');
    // Nginx y proxies similares: no almacenar en búfer (los eventos deben salir al instante).
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    request.socket.setKeepAlive(true);
    request.socket.setNoDelay(true);

    let open = true;
    const write = (chunk: string) => { if (open) response.write(chunk); };
    // Los eventos que lleguen mientras se prepara la conexión se guardan y se envían después.
    const queued: RealtimeMessage[] = [];
    let ready = false;
    const unsubscribe = this.realtime.subscribe(user.id, (message) => {
      if (ready) write(format(message));
      else queued.push(message);
    });
    const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);
    const lifetime = setTimeout(() => response.end(), MAX_LIFETIME_MS);
    const close = () => {
      if (!open) return;
      open = false;
      clearInterval(heartbeat);
      clearTimeout(lifetime);
      unsubscribe();
    };
    request.on('close', close);
    response.on('close', close);

    write(`retry: ${RETRY_MS}\n\n`);
    try {
      const sent = new Set<string>();
      if (lastEventId) {
        for (const notification of await this.notifications.createdAfter(user.id, lastEventId)) {
          sent.add(notification.id);
          write(format({ event: 'notification', id: notification.id, data: { notification, unreadCount: -1 } }));
        }
      }
      const { count } = await this.notifications.unreadCount(user.id);
      write(format({ event: 'sync', data: { unreadCount: count } }));
      ready = true;
      for (const message of queued) {
        if (message.event === 'notification' && sent.has(message.id)) continue;
        write(format(message));
      }
    } catch {
      response.end();
    }
  }
}
