import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { OutboxRelay } from './outbox.relay';

type Db = Prisma.TransactionClient | PrismaService;

/**
 * Transactional Outbox: los módulos guardan aquí sus eventos de dominio DENTRO de la misma
 * transacción que el cambio que los produce. Así un evento existe si y solo si el cambio se
 * confirmó, aunque el proceso caiga justo después. `OutboxRelay` los entrega a los consumidores.
 */
@Injectable()
export class OutboxService {
  constructor(private readonly relay: OutboxRelay) {}

  /**
   * Encola un evento. Con `dedupeKey`, un segundo intento con la misma clave se ignora.
   * Devuelve `false` si ya existía.
   */
  async enqueue(db: Db, type: string, payload: object, dedupeKey?: string): Promise<boolean> {
    const { count } = await db.outboxEvent.createMany({
      data: [{ type, payload: payload as Prisma.InputJsonValue, dedupeKey }],
      skipDuplicates: true,
    });
    return count > 0;
  }

  /** Llamar tras confirmar la transacción: entrega los eventos pendientes al momento. */
  dispatch(): void {
    this.relay.kick();
  }
}
