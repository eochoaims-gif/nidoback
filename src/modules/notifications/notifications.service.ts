import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, Prisma, Role, type Notification } from '../../generated/prisma/client';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsEmail } from './notifications-email.service';
import {
  CATEGORY_TYPES, categoryOf, type NotificationDto, type NotificationsQueryDto, type NotificationsSummaryDto,
  type UpdateNotificationDto,
} from './notifications.dto';

/** Notificación originada por un evento del outbox: `eventId` la hace idempotente. */
export interface EventNotificationInput {
  eventId: string;
  type: NotificationType;
  propertyId?: string;
  params?: NotificationDto['params'];
}

/** Avisos a administración que dejan de requerir acción cuando alguien los atiende. */
export type ResolvableType = Extract<NotificationType, 'property_submitted' | 'property_reported' | 'property_sensitive_edit'>;

/** Sin leer, no archivadas, no eliminadas: lo que cuenta el contador. */
const UNREAD = { deletedAt: null, archivedAt: null, readAt: null } satisfies Prisma.NotificationWhereInput;

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly email: NotificationsEmail,
  ) {}

  /**
   * Crea la notificación del evento para cada destinatario y devuelve SOLO las recién creadas:
   * si el evento se reprocesa (entrega al menos una vez), no se duplica ni se vuelve a avisar.
   * El correo se encola en la misma transacción: no se pierde si el proceso cae justo después.
   */
  async createForEvent(userIds: string[], input: EventNotificationInput): Promise<Notification[]> {
    if (!userIds.length) return [];
    const created = await this.prisma.$transaction(async (tx) => {
      const notifications = await tx.notification.createManyAndReturn({
        data: userIds.map((userId) => ({
          userId,
          eventId: input.eventId,
          type: input.type,
          propertyId: input.propertyId,
          params: input.params ?? Prisma.JsonNull,
        })),
        skipDuplicates: true,
      });
      await this.email.enqueue(tx, notifications);
      return notifications;
    });
    this.email.dispatch();
    return created;
  }

  adminIds(): Promise<string[]> {
    return this.prisma.user.findMany({ where: { role: Role.ADMIN, blockedAt: null }, select: { id: true } })
      .then((admins) => admins.map((admin) => admin.id));
  }

  /**
   * Ya no hay nada que revisar: los avisos de ese tipo sobre el anuncio quedan resueltos (y leídos)
   * para todos los administradores. Devuelve a quién afectó.
   */
  async resolvePending(type: ResolvableType, propertyId: string): Promise<string[]> {
    const where = { type, propertyId, resolvedAt: null } satisfies Prisma.NotificationWhereInput;
    const affected = await this.prisma.notification.findMany({ where, select: { userId: true }, distinct: ['userId'] });
    if (!affected.length) return [];
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.notification.updateMany({ where: { ...where, readAt: null }, data: { resolvedAt: now, readAt: now } }),
      this.prisma.notification.updateMany({ where, data: { resolvedAt: now } }),
    ]);
    return affected.map((row) => row.userId);
  }

  /** Para reenviar lo perdido durante una reconexión del stream (`Last-Event-ID`). */
  async createdAfter(userId: string, notificationId: string, limit = 50): Promise<NotificationDto[]> {
    const last = await this.prisma.notification.findFirst({ where: { id: notificationId, userId }, select: { createdAt: true } });
    if (!last) return [];
    const items = await this.prisma.notification.findMany({
      where: { userId, deletedAt: null, createdAt: { gt: last.createdAt } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return items.map(toDto);
  }

  /** Cambios sin leer desde la última visita registrada. */
  async summary(userId: string): Promise<NotificationsSummaryDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { notificationsSeenAt: true } });
    const seenAt = user?.notificationsSeenAt ?? null;
    const newer = { userId, ...UNREAD, ...(seenAt ? { createdAt: { gt: seenAt } } : {}) } satisfies Prisma.NotificationWhereInput;
    const [unreadCount, newSinceCount, latest] = await Promise.all([
      this.prisma.notification.count({ where: { userId, ...UNREAD } }),
      this.prisma.notification.count({ where: newer }),
      this.prisma.notification.findFirst({ where: newer, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }),
    ]);
    return { unreadCount, seenAt: seenAt?.toISOString() ?? null, newSinceCount, latest: latest ? toDto(latest) : null };
  }

  /** Registra que se le mostraron sus notificaciones hasta ahora. */
  async markSeen(userId: string): Promise<{ seenAt: string }> {
    const seenAt = new Date();
    await this.prisma.user.update({ where: { id: userId }, data: { notificationsSeenAt: seenAt } });
    return { seenAt: seenAt.toISOString() };
  }

  async list(userId: string, query: NotificationsQueryDto): Promise<Paginated<NotificationDto>> {
    const where: Prisma.NotificationWhereInput = {
      userId,
      deletedAt: null,
      ...(query.category ? { type: { in: CATEGORY_TYPES[query.category] } } : {}),
      ...(query.view === 'archived' ? { archivedAt: { not: null } } : query.view === 'all' ? {} : { archivedAt: null }),
      ...(query.view === 'unread' ? { readAt: null } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return paginate(items.map(toDto), total, query.page, query.pageSize);
  }

  async unreadCount(userId: string): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({ where: { userId, ...UNREAD } });
    return { count };
  }

  async update(userId: string, id: string, dto: UpdateNotificationDto): Promise<NotificationDto> {
    const current = await this.find(userId, id);
    const now = new Date();
    const updated = await this.prisma.notification.update({
      where: { id: current.id },
      data: {
        readAt: dto.read === undefined ? undefined : dto.read ? (current.readAt ?? now) : null,
        archivedAt: dto.archived === undefined ? undefined : dto.archived ? (current.archivedAt ?? now) : null,
      },
    });
    return toDto(updated);
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, deletedAt: null, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  /** Vacía la carpeta de archivadas (borrado lógico). */
  async clearArchived(userId: string): Promise<{ deleted: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, deletedAt: null, archivedAt: { not: null } },
      data: { deletedAt: new Date() },
    });
    return { deleted: result.count };
  }

  /** Borrado lógico: conserva el registro de la decisión para auditoría. */
  async remove(userId: string, id: string): Promise<void> {
    const current = await this.find(userId, id);
    await this.prisma.notification.update({ where: { id: current.id }, data: { deletedAt: new Date() } });
  }

  private async find(userId: string, id: string): Promise<Notification> {
    const notification = await this.prisma.notification.findFirst({ where: { id, userId, deletedAt: null } });
    if (!notification) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notificación no encontrada.' });
    return notification;
  }
}

export function toDto(notification: Notification): NotificationDto {
  return {
    id: notification.id,
    type: notification.type,
    category: categoryOf(notification.type),
    params: (notification.params as NotificationDto['params']) ?? null,
    propertyId: notification.propertyId,
    createdAt: notification.createdAt.toISOString(),
    readAt: notification.readAt?.toISOString() ?? null,
    archivedAt: notification.archivedAt?.toISOString() ?? null,
    resolvedAt: notification.resolvedAt?.toISOString() ?? null,
  };
}
