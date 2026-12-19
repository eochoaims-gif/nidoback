import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role, type Notification, type NotificationType } from '../../generated/prisma/client';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CATEGORY_TYPES, categoryOf, type NotificationDto, type NotificationsQueryDto, type UpdateNotificationDto,
} from './notifications.dto';

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  propertyId?: string;
  params?: NotificationDto['params'];
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  create(input: CreateNotificationInput): Promise<Notification> {
    return this.prisma.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        propertyId: input.propertyId,
        params: input.params ?? Prisma.JsonNull,
      },
    });
  }

  /** Crea la misma notificación para cada administrador. Devuelve cuántas se crearon. */
  async createForAdmins(input: Omit<CreateNotificationInput, 'userId'>): Promise<number> {
    const admins = await this.prisma.user.findMany({ where: { role: Role.ADMIN }, select: { id: true } });
    if (!admins.length) return 0;
    const { count } = await this.prisma.notification.createMany({
      data: admins.map((admin) => ({
        userId: admin.id,
        type: input.type,
        propertyId: input.propertyId,
        params: input.params ?? Prisma.JsonNull,
      })),
    });
    return count;
  }

  async list(userId: string, query: NotificationsQueryDto): Promise<Paginated<NotificationDto>> {
    const where: Prisma.NotificationWhereInput = {
      userId,
      deletedAt: null,
      ...(query.category ? { type: { in: CATEGORY_TYPES[query.category] } } : {}),
      ...(query.view === 'archived' ? { archivedAt: { not: null } } : query.view === 'all' ? {} : { archivedAt: null }),
      ...(query.view === 'unread' ? { readAt: null } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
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
    const count = await this.prisma.notification.count({ where: { userId, deletedAt: null, archivedAt: null, readAt: null } });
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

function toDto(notification: Notification): NotificationDto {
  return {
    id: notification.id,
    type: notification.type,
    category: categoryOf(notification.type),
    params: (notification.params as NotificationDto['params']) ?? null,
    propertyId: notification.propertyId,
    createdAt: notification.createdAt.toISOString(),
    readAt: notification.readAt?.toISOString() ?? null,
    archivedAt: notification.archivedAt?.toISOString() ?? null,
  };
}
