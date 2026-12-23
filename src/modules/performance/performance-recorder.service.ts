import { Injectable, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHmac, randomBytes } from 'node:crypto';
import { addDays, swissDay } from '../../common/utils/date-range';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import type { RequestMeta } from '../../common/utils/request-meta';
import { Prisma, Role } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PUBLIC_PROPERTY_WHERE } from '../properties/contract-codes';
import type { PropertyEventType } from './dto/performance.dto';
import type { Metric } from './performance-period';

/** Cubre el periodo más largo (365 días) y el anterior con el que se compara. */
export const STATS_RETENTION_DAYS = 760;

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|facebookexternalhit|whatsapp\/|curl|wget|python|axios|node-fetch/i;

/** Un contacto implica una visita: así la tasa de contacto nunca pasa del 100 %. */
const METRICS_OF: Record<PropertyEventType, Metric[]> = {
  view: ['views'],
  whatsapp: ['views', 'contacts', 'whatsapp'],
  phone: ['views', 'contacts', 'phone'],
  email: ['views', 'contacts', 'email'],
};

/**
 * Registra visitas y contactos de la ficha pública sin cookies y sin guardar IP ni usuario: solo suma
 * contadores diarios. Para no contar dos veces al mismo visitante usa una huella con una sal aleatoria
 * que se borra, junto con las huellas, al cambiar de día.
 */
@Injectable()
export class PerformanceRecorder {
  private salt: { day: string; value: string } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async record(slug: string, type: PropertyEventType, visitor: RequestMeta, user?: AuthenticatedUser, now = new Date()): Promise<void> {
    const property = await this.prisma.property.findFirst({
      where: { OR: [{ slug }, { id: slug }], ...PUBLIC_PROPERTY_WHERE },
      select: { id: true, ownerId: true },
    });
    if (!property) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
    if (user && (user.id === property.ownerId || user.role === Role.ADMIN)) return;
    if (!visitor.userAgent || BOT.test(visitor.userAgent)) return;

    const day = swissDay(now);
    const salt = await this.saltOf(day);
    const visits = METRICS_OF[type].map((metric) => {
      const key = createHmac('sha256', salt).update(JSON.stringify([visitor.ip, visitor.userAgent, property.id, metric])).digest('base64url');
      return Prisma.sql`(${key}, ${metric})`;
    });
    // Una sola sentencia: solo suman las huellas nuevas, aunque lleguen dos peticiones a la vez.
    await this.prisma.$executeRaw`
      WITH "input" ("key", "metric") AS (VALUES ${Prisma.join(visits)}),
      "fresh" AS (
        INSERT INTO "PropertyStatVisit" ("key", "day") SELECT "key", ${day}::date FROM "input"
        ON CONFLICT DO NOTHING RETURNING "key"
      ),
      "added" AS (SELECT "metric" FROM "input" JOIN "fresh" USING ("key"))
      INSERT INTO "PropertyDailyStat" AS s ("propertyId", "day", "views", "contacts", "whatsapp", "phone", "email")
      SELECT ${property.id}, ${day}::date,
        count(*) FILTER (WHERE "metric" = 'views'), count(*) FILTER (WHERE "metric" = 'contacts'),
        count(*) FILTER (WHERE "metric" = 'whatsapp'), count(*) FILTER (WHERE "metric" = 'phone'),
        count(*) FILTER (WHERE "metric" = 'email')
      FROM "added" HAVING count(*) > 0
      ON CONFLICT ("propertyId", "day") DO UPDATE SET
        "views" = s."views" + EXCLUDED."views", "contacts" = s."contacts" + EXCLUDED."contacts",
        "whatsapp" = s."whatsapp" + EXCLUDED."whatsapp", "phone" = s."phone" + EXCLUDED."phone",
        "email" = s."email" + EXCLUDED."email"`;
  }

  /** Compartida en la base: un reinicio o una segunda instancia no vuelven a contar a los mismos visitantes. */
  private async saltOf(day: string): Promise<string> {
    if (this.salt?.day === day) return this.salt.value;
    const date = new Date(`${day}T00:00:00Z`);
    const { count } = await this.prisma.propertyStatSalt.createMany({ data: { day: date, salt: randomBytes(32).toString('base64url') }, skipDuplicates: true });
    const { salt } = await this.prisma.propertyStatSalt.findUniqueOrThrow({ where: { day: date } });
    this.salt = { day, value: salt };
    // Primera visita del día: borra lo anterior aunque la tarea nocturna no se haya ejecutado.
    if (count) await this.purge(day);
    return salt;
  }

  @Cron('10 0 * * *', { name: 'property-stats-retention', timeZone: 'Europe/Zurich' })
  async purgeDaily(now = new Date()): Promise<void> {
    await this.purge(swissDay(now));
  }

  private async purge(today: string): Promise<void> {
    const day = new Date(`${today}T00:00:00Z`);
    await this.prisma.$transaction([
      this.prisma.propertyStatSalt.deleteMany({ where: { day: { lt: day } } }),
      this.prisma.propertyStatVisit.deleteMany({ where: { day: { lt: day } } }),
      this.prisma.propertyDailyStat.deleteMany({ where: { day: { lt: new Date(`${addDays(today, -STATS_RETENTION_DAYS)}T00:00:00Z`) } } }),
    ]);
  }
}
