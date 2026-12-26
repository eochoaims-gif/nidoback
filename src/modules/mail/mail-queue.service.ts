import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Cron, CronExpression, Interval } from '@nestjs/schedule';
import { reportError } from '../../common/monitoring/error-reporting';
import { EmailJobStatus, type EmailKind, type Prisma, type User } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { Mailer, type MailMessage, PermanentMailError } from './mailer';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Espera tras cada intento fallido. Al agotarlas, el correo queda como fallido. */
export const RETRY_DELAYS_MS = [1, 5, 30, 120, 360].map((minutes) => minutes * MINUTE_MS);
/** Un correo que no pudo salir en este tiempo ya no interesa. */
const DEFAULT_TTL_MS = 2 * DAY_MS;
const BATCH_SIZE = 5;
/** BATCH_SIZE × SEND_TIMEOUT_MS debe ser menor que la reserva (2 min): nadie retoma un lote en curso. */
const SEND_TIMEOUT_MS = 15_000;
const SWEEP_MS = 30_000;
const RETENTION_MS = 30 * DAY_MS;

export interface EmailJobInput {
  userId: string;
  kind: EmailKind;
  /** De qué trata: id de la notificación o del pedido. */
  refId?: string;
  /** Un segundo intento con la misma clave se ignora. */
  dedupeKey?: string;
  ttlMs?: number;
}

export interface MailContext {
  user: User;
  refId: string | null;
}

/** Redacta el correo justo antes de enviarlo, con los datos de ese momento. `null` = ya no procede. */
export type MailRenderer = (context: MailContext) => Promise<Omit<MailMessage, 'to' | 'idempotencyKey'> | null>;

type ClaimedJob = { id: string; userId: string; kind: EmailKind; refId: string | null; attempts: number; expiresAt: Date };

/**
 * Cola de correos en la base de datos: se encola en la misma transacción que el cambio que lo origina y se envía después,
 * con reintentos. No guarda el texto ni la dirección, solo de qué trata: el módulo dueño registra cómo redactarlo.
 * Con el envío apagado no se encola nada: al encenderlo no salen correos atrasados.
 */
@Injectable()
export class MailQueue implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MailQueue.name);
  private readonly renderers = new Map<EmailKind, MailRenderer>();
  private draining: Promise<void> | null = null;
  private pending = false;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: Mailer,
  ) {}

  get enabled(): boolean {
    return this.mailer.enabled;
  }

  register(kind: EmailKind, renderer: MailRenderer): void {
    this.renderers.set(kind, renderer);
  }

  /** Llame a `dispatch()` después de confirmar la transacción. */
  async enqueue(db: Prisma.TransactionClient, jobs: EmailJobInput[]): Promise<number> {
    if (!this.enabled || !jobs.length) return 0;
    const now = Date.now();
    const { count } = await db.emailJob.createMany({
      data: jobs.map(({ ttlMs, ...job }) => ({ ...job, driver: this.mailer.id, expiresAt: new Date(now + (ttlMs ?? DEFAULT_TTL_MS)) })),
      skipDuplicates: true,
    });
    return count;
  }

  onApplicationBootstrap(): void {
    this.dispatch();
  }

  onModuleDestroy(): void {
    this.stopped = true;
  }

  dispatch(): void {
    if (this.stopped || !this.enabled) return;
    if (this.draining) {
      this.pending = true;
      return;
    }
    setImmediate(() => { void this.drain(); });
  }

  @Interval(SWEEP_MS)
  sweep(): void {
    this.dispatch();
  }

  /** Envía todo lo disponible. Expuesto para pruebas. */
  drain(): Promise<void> {
    this.draining ??= this.run().finally(() => {
      this.draining = null;
      if (this.pending) {
        this.pending = false;
        this.dispatch();
      }
    });
    return this.draining;
  }

  private async run(): Promise<void> {
    try {
      while (!this.stopped && this.enabled) {
        const batch = await this.claim();
        for (const job of batch) await this.process(job);
        if (batch.length < BATCH_SIZE) return;
      }
    } catch (error) {
      if (!this.stopped) this.logger.error(`No se pudo procesar la cola de correos: ${String(error)}`);
    }
  }

  private claim(): Promise<ClaimedJob[]> {
    return this.prisma.$queryRaw<ClaimedJob[]>`
      UPDATE "EmailJob"
      SET "lockedUntil" = NOW() + INTERVAL '2 minutes', "attempts" = "attempts" + 1
      WHERE "id" IN (
        SELECT "id" FROM "EmailJob"
        WHERE "status" = 'pending' AND "driver" = ${this.mailer.id} AND "availableAt" <= NOW()
          AND ("lockedUntil" IS NULL OR "lockedUntil" < NOW())
        ORDER BY "createdAt"
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id", "userId", "kind"::text AS "kind", "refId", "attempts", "expiresAt"`;
  }

  private async process(job: ClaimedJob): Promise<void> {
    try {
      const message = job.expiresAt.getTime() <= Date.now() ? null : await this.render(job);
      if (message) await withTimeout(this.mailer.send(message));
      await this.finish(job.id, message ? { status: EmailJobStatus.sent, sentAt: new Date() } : { status: EmailJobStatus.skipped });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const delay = error instanceof PermanentMailError ? undefined : RETRY_DELAYS_MS[job.attempts - 1];
      if (delay === undefined) {
        this.logger.error(`Correo ${job.kind} (${job.id}) no enviado tras ${job.attempts} intentos: ${reason}`);
        reportError(error);
      } else {
        this.logger.warn(`Correo ${job.kind} (${job.id}) falló en el intento ${job.attempts}: ${reason}`);
      }
      await this.finish(job.id, {
        lastError: reason.slice(0, 500),
        ...(delay === undefined ? { status: EmailJobStatus.failed } : { availableAt: new Date(Date.now() + delay) }),
      });
    }
  }

  private async render(job: ClaimedJob): Promise<MailMessage | null> {
    const renderer = this.renderers.get(job.kind);
    if (!renderer) throw new Error(`Falta el redactor de ${job.kind}.`);
    const user = await this.prisma.user.findUnique({ where: { id: job.userId } });
    if (!user) return null;
    const content = await renderer({ user, refId: job.refId });
    return content && { ...content, to: user.email, idempotencyKey: job.id };
  }

  /** `updateMany`: si la cuenta se borró entretanto, su fila ya no existe y no es un error. */
  private async finish(id: string, data: Prisma.EmailJobUpdateManyMutationInput): Promise<void> {
    await this.prisma.emailJob.updateMany({ where: { id }, data: { ...data, lockedUntil: null } });
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM, { name: 'email-jobs-cleanup', timeZone: 'Europe/Zurich' })
  async purge(): Promise<void> {
    const { count } = await this.prisma.emailJob.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - RETENTION_MS) } } });
    if (count) this.logger.log(`Correos antiguos purgados: ${count}`);
  }
}

async function withTimeout(sending: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('El proveedor de correo no respondió a tiempo.')), SEND_TIMEOUT_MS);
  });
  try {
    await Promise.race([sending, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
