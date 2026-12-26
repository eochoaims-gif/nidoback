import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OrderStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { recordPropertyHistory, type PropertyHistoryEntry } from '../properties/domain/property-history';

/** Cancela los pedidos que no se pagaron a tiempo y retira los destacados comprados que terminaron. */
@Injectable()
export class OrdersScheduler {
  private readonly logger = new Logger(OrdersScheduler.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_10_MINUTES, { name: 'orders-maintenance' })
  async run(now = new Date()): Promise<{ cancelled: number; unfeatured: number }> {
    const { count: cancelled } = await this.prisma.order.updateMany({
      where: { status: OrderStatus.pending, expiresAt: { lte: now } },
      data: { status: OrderStatus.cancelled, openKey: null },
    });
    const unfeatured = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.property.updateManyAndReturn({
        where: { featured: true, featuredUntil: { lte: now } },
        data: { featured: false, featuredUntil: null },
        select: { id: true, status: true },
      });
      await recordPropertyHistory(
        tx,
        ...rows.map(({ id, status }): PropertyHistoryEntry => ({ propertyId: id, actorId: null, action: 'unfeatured', fromStatus: status, toStatus: status })),
      );
      return rows.length;
    });
    if (cancelled || unfeatured) this.logger.log(`Pedidos sin pagar: ${cancelled}; destacados terminados: ${unfeatured}`);
    return { cancelled, unfeatured };
  }
}
