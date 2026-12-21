import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';

/** Metadatos que reciben los consumidores como segundo argumento del evento. */
export interface OutboxEventMeta {
  /** Id del evento en el outbox: clave de idempotencia para los consumidores. */
  eventId: string;
  occurredAt: Date;
}

type ClaimedEvent = { id: string; type: string; payload: unknown; occurredAt: Date; attempts: number };

const BATCH_SIZE = 20;
/** Tras estos intentos el evento queda como fallido (dead letter). */
export const MAX_ATTEMPTS = 8;
/** Barrido de respaldo: reintentos y eventos que quedaron sin entregar (p. ej. tras un reinicio). */
const SWEEP_MS = 5_000;

/** Espera creciente entre reintentos: 2 s, 4 s, 8 s… hasta 10 min. */
export function retryDelayMs(attempts: number): number {
  return Math.min(2 ** attempts * 1000, 10 * 60_000);
}

/**
 * Entrega los eventos del outbox a los consumidores (`@OnEvent(tipo, { suppressErrors: false })`).
 *
 * - Al menos una vez: un evento se marca como procesado solo si todos sus consumidores terminan
 *   sin error; si no, se reintenta con espera creciente. Los consumidores deben ser idempotentes
 *   (usan `meta.eventId`).
 * - Varias instancias de la API pueden ejecutar el relay a la vez: cada evento se reserva con
 *   `FOR UPDATE SKIP LOCKED` y `lockedUntil`.
 * - Se ejecuta en cuanto se confirma un cambio (`kick`) y, como respaldo, cada 5 s.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelay.name);
  private draining: Promise<void> | null = null;
  private pending = false;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {}

  onApplicationBootstrap(): void {
    this.kick();
  }

  onModuleDestroy(): void {
    this.stopped = true;
  }

  /** Programa un vaciado inmediato. Varias llamadas seguidas se agrupan en uno. */
  kick(): void {
    if (this.stopped) return;
    if (this.draining) {
      this.pending = true;
      return;
    }
    setImmediate(() => { void this.drain(); });
  }

  @Interval(SWEEP_MS)
  sweep(): void {
    this.kick();
  }

  /** Procesa todos los eventos disponibles. Expuesto para pruebas. */
  drain(): Promise<void> {
    this.draining ??= this.run().finally(() => {
      this.draining = null;
      if (this.pending) {
        this.pending = false;
        this.kick();
      }
    });
    return this.draining;
  }

  private async run(): Promise<void> {
    try {
      for (;;) {
        if (this.stopped) return;
        const batch = await this.claim();
        if (!batch.length) return;
        for (const event of batch) await this.deliver(event);
        if (batch.length < BATCH_SIZE) return;
      }
    } catch (error) {
      // Sin base de datos, etc.: el barrido lo reintenta.
      if (!this.stopped) this.logger.error(`No se pudo procesar el outbox: ${String(error)}`);
    }
  }

  /** Reserva hasta BATCH_SIZE eventos durante 60 s (si la instancia cae, otra los retoma). */
  private claim(): Promise<ClaimedEvent[]> {
    return this.prisma.$queryRaw<ClaimedEvent[]>`
      UPDATE "OutboxEvent"
      SET "lockedUntil" = NOW() + INTERVAL '60 seconds', "attempts" = "attempts" + 1
      WHERE "id" IN (
        SELECT "id" FROM "OutboxEvent"
        WHERE "processedAt" IS NULL AND "failedAt" IS NULL AND "availableAt" <= NOW()
          AND ("lockedUntil" IS NULL OR "lockedUntil" < NOW())
        ORDER BY "occurredAt"
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id", "type", "payload", "occurredAt", "attempts"`;
  }

  private async deliver(event: ClaimedEvent): Promise<void> {
    const meta: OutboxEventMeta = { eventId: event.id, occurredAt: event.occurredAt };
    try {
      await this.events.emitAsync(event.type, event.payload, meta);
      await this.prisma.outboxEvent.update({
        where: { id: event.id },
        data: { processedAt: new Date(), lockedUntil: null, lastError: null },
      });
    } catch (error) {
      const failed = event.attempts >= MAX_ATTEMPTS;
      const message = error instanceof Error ? error.message : String(error);
      this.logger[failed ? 'error' : 'warn'](
        `Evento ${event.type} (${event.id}) falló en el intento ${event.attempts}${failed ? '; queda como fallido' : ''}: ${message}`,
      );
      await this.prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          lockedUntil: null,
          lastError: message.slice(0, 1000),
          ...(failed ? { failedAt: new Date() } : { availableAt: new Date(Date.now() + retryDelayMs(event.attempts)) }),
        },
      }).catch(() => undefined);
    }
  }
}
