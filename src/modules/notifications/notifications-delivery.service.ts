import { Injectable, Logger } from '@nestjs/common';
import type { Notification, NotificationType } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsPush } from './notifications-push.service';
import { NotificationsRealtime } from './notifications-realtime.service';
import { NotificationsService, toDto } from './notifications.service';

/**
 * Fan-out: una notificación ya guardada en la bandeja (fuente de verdad) se entrega por cada
 * canal disponible. Los fallos de un canal no afectan a los demás ni a la bandeja.
 * - Tiempo real (SSE) a las pestañas abiertas del usuario.
 * - Web Push a sus navegadores suscritos (avisa con Nido cerrado).
 */
@Injectable()
export class NotificationsDelivery {
  private readonly logger = new Logger(NotificationsDelivery.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly realtime: NotificationsRealtime,
    private readonly push: NotificationsPush,
  ) {}

  async deliver(created: Notification[]): Promise<void> {
    if (!created.length) return;
    const recipients = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(created.map((item) => item.userId))] } },
      select: { id: true, language: true, role: true },
    });
    const byId = new Map(recipients.map((user) => [user.id, user]));

    await Promise.all(created.map(async (notification) => {
      try {
        const { count } = await this.notifications.unreadCount(notification.userId);
        this.realtime.publish(notification.userId, {
          event: 'notification',
          id: notification.id,
          data: { notification: toDto(notification), unreadCount: count },
        });
      } catch (error) {
        this.logger.warn(`Aviso en tiempo real no enviado: ${String(error)}`);
      }
      const recipient = byId.get(notification.userId);
      if (recipient) await this.push.send(notification, recipient);
    }));
  }

  /** Avisa a quienes tenían el aviso de que ya no requiere acción (actualizan su contador). */
  async resolved(type: NotificationType, propertyId: string, userIds: string[]): Promise<void> {
    await Promise.all(userIds.map(async (userId) => {
      try {
        const { count } = await this.notifications.unreadCount(userId);
        this.realtime.publish(userId, { event: 'resolved', data: { notificationType: type, propertyId, unreadCount: count } });
      } catch (error) {
        this.logger.warn(`Aviso de resolución no enviado: ${String(error)}`);
      }
    }));
  }
}
