import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationType, PropertyStatus } from '../../generated/prisma/client';
import { DomainEvents, PropertyCheckClosedEvent, PropertyExpiringEvent } from '../../common/events/domain-events';
import { PrismaService } from '../../prisma/prisma.service';
import { OutboxService } from '../outbox/outbox.service';
import { recordPropertyHistory, type PropertyHistoryEntry } from './domain/property-history';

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
    const expired = await this.prisma.$transaction(async (tx) => {
      let count = 0;
      // Estado por estado, para registrar en el historial desde cuál venció cada anuncio.
      for (const fromStatus of [PropertyStatus.published, PropertyStatus.paused]) {
        const rows = await tx.property.updateManyAndReturn({
          where: { status: fromStatus, expiresAt: { lte: now } },
          data: { status: PropertyStatus.expired },
          select: { id: true, pendingCheckSince: true },
        });
        await recordPropertyHistory(
          tx,
          ...rows.map(({ id }): PropertyHistoryEntry => ({ propertyId: id, actorId: null, action: 'expired', fromStatus, toStatus: PropertyStatus.expired })),
        );
        // Vencido deja de verse: ya no hay nada que comprobar.
        for (const { id } of rows.filter((row) => row.pendingCheckSince)) {
          await this.outbox.enqueue(tx, DomainEvents.PropertyCheckClosed, new PropertyCheckClosedEvent(id));
        }
        count += rows.length;
      }
      return count;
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
      // Un solo aviso por vencimiento: si se renueva, se vuelve a avisar.
      const windowStart = property.expiresAt!.getTime() - WARNING_DAYS * DAY_MS;
      const alreadyWarned = await this.prisma.notification.count({
        where: {
          type: NotificationType.property_expiring,
          propertyId: property.id,
          createdAt: { gte: new Date(Math.max(windowStart, property.publishedAt?.getTime() ?? 0)) },
        },
      });
      if (alreadyWarned) continue;
      // La clave evita un segundo aviso si la tarea se repite antes de procesar el primero.
      const enqueued = await this.outbox.enqueue(
        this.prisma,
        DomainEvents.PropertyExpiring,
        new PropertyExpiringEvent(property.id, property.ownerId, property.title, property.expiresAt!),
        `${DomainEvents.PropertyExpiring}:${property.id}:${property.expiresAt!.toISOString()}`,
      );
      if (enqueued) warned++;
    }
    if (warned || expired) this.outbox.dispatch();

    if (expired || warned) this.logger.log(`Vencidos: ${expired}; avisos: ${warned}`);
    return { expired, warned };
  }
}
