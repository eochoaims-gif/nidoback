import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationType, PropertyStatus } from '../../generated/prisma/client';
import { DomainEvents, PropertyExpiringEvent } from '../../common/events/domain-events';
import { PrismaService } from '../../prisma/prisma.service';
import { OutboxService } from '../outbox/outbox.service';

const WARNING_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Tarea diaria: vence anuncios caducados y avisa de los que caducan pronto (actor `system`). */
@Injectable()
export class PropertyExpirationScheduler {
  private readonly logger = new Logger(PropertyExpirationScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'property-expiration', timeZone: 'Europe/Zurich' })
  async run(now = new Date()): Promise<{ expired: number; warned: number }> {
    const expired = await this.prisma.property.updateMany({
      where: { status: { in: [PropertyStatus.published, PropertyStatus.paused] }, expiresAt: { lte: now } },
      data: { status: PropertyStatus.expired },
    });

    const expiring = await this.prisma.property.findMany({
      where: {
        status: PropertyStatus.published,
        expiresAt: { gt: now, lte: new Date(now.getTime() + WARNING_DAYS * DAY_MS) },
      },
      select: { id: true, ownerId: true, title: true, expiresAt: true, publishedAt: true },
    });

    let warned = 0;
    for (const property of expiring) {
      // Un solo aviso por publicación.
      const alreadyWarned = await this.prisma.notification.count({
        where: {
          type: NotificationType.property_expiring,
          propertyId: property.id,
          createdAt: { gte: property.publishedAt ?? new Date(0) },
        },
      });
      if (alreadyWarned) continue;
      // La clave evita un segundo aviso si la tarea se repite antes de procesar el primero.
      const enqueued = await this.outbox.enqueue(
        this.prisma,
        DomainEvents.PropertyExpiring,
        new PropertyExpiringEvent(property.id, property.ownerId, property.title, property.expiresAt!),
        `${DomainEvents.PropertyExpiring}:${property.id}:${(property.publishedAt ?? new Date(0)).toISOString()}`,
      );
      if (enqueued) warned++;
    }
    if (warned) this.outbox.dispatch();

    if (expired.count || warned) this.logger.log(`Vencidos: ${expired.count}; avisos: ${warned}`);
    return { expired: expired.count, warned };
  }
}
