import { Injectable } from '@nestjs/common';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { addDays, rangeStart } from '../../common/utils/date-range';
import { type Operation, Prisma, PropertyStatus, type PropertyType } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { daysOf, isComparable, METRICS, periodOf, toTotals, type Counters, type PerformanceDays } from '../performance/performance-period';
import { fromOperation, fromPropertyType } from '../properties/contract-codes';
import {
  ACTIVITY_METRICS, type ActivityMetric, type AdminAnalyticsDto, type AnalyticsPropertiesQueryDto, type AnalyticsPropertyDto, type AnalyticsSort,
} from './analytics.dto';

const TOP_CITIES = 10;
const HOUR_SECONDS = 3600;
const DAY_MS = 24 * HOUR_SECONDS * 1000;
/** Las fechas se guardan en UTC sin zona: se pasan al día de Suiza para agruparlas. */
const SWISS_DAY = Prisma.sql`to_char("at" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Zurich', 'YYYY-MM-DD')`;
/** Decisiones de administración sobre un anuncio en revisión (no cuentan las retiradas por el anunciante). */
const REVIEW_ACTIONS = Prisma.sql`('approved', 'rejected', 'changes_requested')`;

/** De dónde sale cada hecho. Lo que se borra (cuentas, anuncios) deja de contar también en el pasado. */
const ACTIVITY_SOURCES: Record<ActivityMetric, Prisma.Sql> = {
  newUsers: Prisma.sql`SELECT "createdAt" AS "at" FROM "User" WHERE "role" <> 'ADMIN'`,
  verifiedAdvertisers: Prisma.sql`SELECT "createdAt" AS "at" FROM "VerificationHistoryItem" WHERE "status" = 'approved'`,
  submitted: Prisma.sql`SELECT "createdAt" AS "at" FROM "PropertyStatusHistory" WHERE "action" = 'submitted'`,
  approved: Prisma.sql`SELECT "createdAt" AS "at" FROM "PropertyStatusHistory" WHERE "action" = 'approved'`,
  reports: Prisma.sql`SELECT "createdAt" AS "at" FROM "PropertyReport"`,
};

const SORT_COLUMNS: Record<AnalyticsSort, Prisma.Sql> = {
  views: Prisma.sql`"views"`,
  contacts: Prisma.sql`"contacts"`,
  contactRate: Prisma.sql`"contacts"::float8 / NULLIF("views", 0)`,
  favorites: Prisma.sql`"favorites"`,
  title: Prisma.sql`lower("title")`,
};

type RankingRow = Omit<AnalyticsPropertyDto, 'owner' | 'totals'> & Counters & { ownerId: string; ownerName: string };

/** Analítica de toda la plataforma. Solo cifras agregadas: no hay datos de los visitantes. */
@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(days: PerformanceDays, now = new Date()): Promise<AdminAnalyticsDto> {
    const period = periodOf(days, now);
    const [audience, breakdown, activity, review, cities] = await Promise.all([
      this.audience(period.previousFrom, period.to),
      this.breakdown(period.from, period.to),
      this.activity(period.previousFrom, period.to),
      this.review(period.from, period.to, now),
      this.cities(period.from, period.to),
    ]);
    const inPeriod = (day: string) => day >= period.from;
    const sumBy = <K extends string>(keys: readonly K[], rows: Map<string, Partial<Record<K, number>>>, include: (day: string) => boolean) => {
      const included = [...rows].filter(([day]) => include(day));
      return Object.fromEntries(keys.map((key) => [key, included.reduce((total, [, row]) => total + (row[key] ?? 0), 0)])) as Record<K, number>;
    };
    const previousActivity = sumBy(ACTIVITY_METRICS, activity.byDay, (day) => !inPeriod(day));

    return {
      period,
      audience: {
        measuredSince: audience.since,
        totals: toTotals(sumBy(METRICS, audience.byDay, inPeriod)),
        previous: isComparable(period, audience.since) ? toTotals(sumBy(METRICS, audience.byDay, (day) => !inPeriod(day))) : null,
        ...breakdown,
      },
      activity: {
        totals: sumBy(ACTIVITY_METRICS, activity.byDay, inPeriod),
        previous: Object.fromEntries(
          ACTIVITY_METRICS.map((metric) => [metric, isComparable(period, activity.since[metric]) ? previousActivity[metric] : null]),
        ) as AdminAnalyticsDto['activity']['previous'],
      },
      daily: daysOf(period).map((date) => ({
        date,
        ...pick(METRICS, audience.byDay.get(date)),
        ...pick(ACTIVITY_METRICS, activity.byDay.get(date)),
      })),
      review,
      cities,
    };
  }

  /** Anuncios publicados alguna vez, de cualquier anunciante, por su rendimiento en el periodo. */
  async properties(query: AnalyticsPropertiesQueryDto): Promise<Paginated<AnalyticsPropertyDto>> {
    const { from, to } = periodOf(query.days);
    const contains = `%${(query.q ?? '').replace(/[\\%_]/g, '\\$&')}%`;
    const where = Prisma.sql`p."publishedAt" IS NOT NULL ${
      query.q ? Prisma.sql`AND (p."title" ILIKE ${contains} OR p."city" ILIKE ${contains} OR u."name" ILIKE ${contains} OR u."email" ILIKE ${contains})` : Prisma.empty
    }`;
    const direction = query.order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const [rows, [{ total }]] = await Promise.all([
      this.prisma.$queryRaw<RankingRow[]>`
        SELECT * FROM (
          SELECT p."id", p."slug", p."title", p."city", p."status"::text AS "status", u."id" AS "ownerId", u."name" AS "ownerName",
            COALESCE(s."views", 0)::int AS "views", COALESCE(s."contacts", 0)::int AS "contacts", COALESCE(s."whatsapp", 0)::int AS "whatsapp",
            COALESCE(s."phone", 0)::int AS "phone", COALESCE(s."email", 0)::int AS "email",
            (SELECT COUNT(*)::int FROM "Favorite" f WHERE f."propertyId" = p."id") AS "favorites"
          FROM "Property" p
          JOIN "User" u ON u."id" = p."ownerId"
          LEFT JOIN (
            SELECT "propertyId", SUM("views") AS "views", SUM("contacts") AS "contacts", SUM("whatsapp") AS "whatsapp", SUM("phone") AS "phone", SUM("email") AS "email"
            FROM "PropertyDailyStat" WHERE "day" BETWEEN ${from}::date AND ${to}::date GROUP BY "propertyId"
          ) s ON s."propertyId" = p."id"
          WHERE ${where}
        ) ranking
        ORDER BY ${SORT_COLUMNS[query.sort]} ${direction} NULLS LAST, lower("title"), "id"
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      this.prisma.$queryRaw<[{ total: number }]>`SELECT COUNT(*)::int AS "total" FROM "Property" p JOIN "User" u ON u."id" = p."ownerId" WHERE ${where}`,
    ]);
    const items = rows.map(({ ownerId, ownerName, favorites, id, slug, title, city, status, ...counters }) => ({
      id, slug, title, city, status, owner: { id: ownerId, name: ownerName }, totals: toTotals(counters), favorites,
    }));
    return paginate(items, total, query.page, query.pageSize);
  }

  private async audience(from: string, to: string) {
    const [rows, first] = await Promise.all([
      this.prisma.propertyDailyStat.groupBy({
        by: ['day'],
        where: { day: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
        _sum: { views: true, contacts: true, whatsapp: true, phone: true, email: true },
      }),
      this.prisma.propertyDailyStat.aggregate({ _min: { day: true } }),
    ]);
    const byDay = new Map(rows.map((row) => [isoDay(row.day), toTotals(row._sum) as Counters]));
    return { byDay, since: first._min.day && isoDay(first._min.day) };
  }

  /** Visitas y contactos por operación y por tipo de propiedad. */
  private async breakdown(from: string, to: string): Promise<Pick<AdminAnalyticsDto['audience'], 'byOperation' | 'byPropertyType'>> {
    const rows = await this.prisma.$queryRaw<{ operation: Operation; type: PropertyType | null; views: number; contacts: number }[]>`
      SELECT p."operation"::text AS "operation", p."propertyType"::text AS "type", SUM(s."views")::int AS "views", SUM(s."contacts")::int AS "contacts"
      FROM "PropertyDailyStat" s JOIN "Property" p ON p."id" = s."propertyId"
      WHERE s."day" BETWEEN ${from}::date AND ${to}::date
      GROUP BY 1, 2 HAVING SUM(s."views") > 0 OR SUM(s."contacts") > 0
      ORDER BY 1, 2`;
    return {
      byOperation: groupAudience(rows, (row) => row.operation).map(({ key, ...sums }) => ({ operation: fromOperation(key), ...sums })),
      byPropertyType: groupAudience(rows, (row) => row.type).map(({ key, ...sums }) => ({ type: fromPropertyType(key), ...sums })),
    };
  }

  private async activity(from: string, to: string) {
    const [start, end] = bounds(from, to);
    const union = (select: (metric: ActivityMetric) => Prisma.Sql) => Prisma.join(ACTIVITY_METRICS.map(select), ' UNION ALL ');
    const [rows, firsts] = await Promise.all([
      this.prisma.$queryRaw<{ metric: ActivityMetric; day: string; count: number }[]>`${union(
        (metric) => Prisma.sql`
          SELECT ${metric}::text AS "metric", ${SWISS_DAY} AS "day", COUNT(*)::int AS "count"
          FROM (${ACTIVITY_SOURCES[metric]}) source WHERE "at" >= ${start} AND "at" < ${end} GROUP BY 2`,
      )}`,
      this.prisma.$queryRaw<{ metric: ActivityMetric; day: string | null }[]>`${union(
        (metric) => Prisma.sql`SELECT ${metric}::text AS "metric", ${SWISS_DAY} AS "day" FROM (SELECT MIN("at") AS "at" FROM (${ACTIVITY_SOURCES[metric]}) source) first`,
      )}`,
    ]);
    const byDay = new Map<string, Partial<Record<ActivityMetric, number>>>();
    for (const { metric, day, count } of rows) byDay.set(day, { ...byDay.get(day), [metric]: count });
    return { byDay, since: Object.fromEntries(firsts.map(({ metric, day }) => [metric, day])) as Record<ActivityMetric, string | null> };
  }

  private async review(from: string, to: string, now: Date): Promise<AdminAnalyticsDto['review']> {
    const [start, end] = bounds(from, to);
    const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
    const [[decisions], [queue]] = await Promise.all([
      // Cada decisión se compara con el último envío anterior de ese anuncio.
      this.prisma.$queryRaw<[{ decided: number; approved: number; rejected: number; changesRequested: number; seconds: number | null }]>`
        SELECT COUNT(*)::int AS "decided",
          COUNT(*) FILTER (WHERE d."action" = 'approved')::int AS "approved",
          COUNT(*) FILTER (WHERE d."action" = 'rejected')::int AS "rejected",
          COUNT(*) FILTER (WHERE d."action" = 'changes_requested')::int AS "changesRequested",
          percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM d."createdAt" - sent."at"))::float8 AS "seconds"
        FROM "PropertyStatusHistory" d
        LEFT JOIN LATERAL (
          SELECT MAX(s."createdAt") AS "at" FROM "PropertyStatusHistory" s
          WHERE s."propertyId" = d."propertyId" AND s."action" = 'submitted' AND s."createdAt" <= d."createdAt"
        ) sent ON TRUE
        WHERE d."action" IN ${REVIEW_ACTIONS} AND d."createdAt" >= ${start} AND d."createdAt" < ${end}`,
      this.prisma.$queryRaw<[{ pending: number; oldest: Date | null } & AdminAnalyticsDto['review']['pendingAge']]>`
        SELECT COUNT(*)::int AS "pending", MIN(sent."at") AS "oldest",
          COUNT(*) FILTER (WHERE sent."at" > ${ago(1)})::int AS "under1d",
          COUNT(*) FILTER (WHERE sent."at" <= ${ago(1)} AND sent."at" > ${ago(3)})::int AS "d1to3",
          COUNT(*) FILTER (WHERE sent."at" <= ${ago(3)} AND sent."at" > ${ago(7)})::int AS "d3to7",
          COUNT(*) FILTER (WHERE sent."at" <= ${ago(7)})::int AS "over7d",
          COUNT(*) FILTER (WHERE sent."at" IS NULL)::int AS "unknown"
        FROM "Property" p
        LEFT JOIN LATERAL (
          SELECT MAX(s."createdAt") AS "at" FROM "PropertyStatusHistory" s WHERE s."propertyId" = p."id" AND s."action" = 'submitted'
        ) sent ON TRUE
        WHERE p."status" = 'in_review'`,
    ]);
    const { pending, oldest, ...pendingAge } = queue;
    return {
      decided: decisions.decided,
      decisions: { approved: decisions.approved, rejected: decisions.rejected, changesRequested: decisions.changesRequested },
      medianHours: decisions.seconds === null ? null : Math.round((decisions.seconds / HOUR_SECONDS) * 10) / 10,
      pending,
      pendingAge,
      oldestPendingAt: oldest?.toISOString() ?? null,
    };
  }

  private async cities(from: string, to: string): Promise<AdminAnalyticsDto['cities']> {
    const rows = await this.prisma.$queryRaw<{ city: string; listings: number; views: number; contacts: number }[]>`
      SELECT p."city", COUNT(*) FILTER (WHERE p."status" = ${PropertyStatus.published}::"PropertyStatus")::int AS "listings",
        COALESCE(SUM(s."views"), 0)::int AS "views", COALESCE(SUM(s."contacts"), 0)::int AS "contacts"
      FROM "Property" p
      LEFT JOIN (
        SELECT "propertyId", SUM("views") AS "views", SUM("contacts") AS "contacts"
        FROM "PropertyDailyStat" WHERE "day" BETWEEN ${from}::date AND ${to}::date GROUP BY "propertyId"
      ) s ON s."propertyId" = p."id"
      WHERE p."publishedAt" IS NOT NULL AND p."city" <> ''
      GROUP BY p."city"
      HAVING COALESCE(SUM(s."views"), 0) > 0 OR COUNT(*) FILTER (WHERE p."status" = 'published') > 0
      ORDER BY "views" DESC, "listings" DESC, p."city" LIMIT ${TOP_CITIES}`;
    return rows.map((row) => ({ ...row, contactRate: toTotals(row).contactRate }));
  }
}

const pick = <K extends string>(keys: readonly K[], row?: Partial<Record<K, number>>) => Object.fromEntries(keys.map((key) => [key, row?.[key] ?? 0])) as Record<K, number>;
/** Suma por grupo, de más a menos visitas (a igualdad, más contactos). */
function groupAudience<R extends { views: number; contacts: number }, K>(rows: R[], keyOf: (row: R) => K) {
  const groups = new Map<K, { key: K; views: number; contacts: number }>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key) ?? { key, views: 0, contacts: 0 };
    groups.set(key, { key, views: group.views + row.views, contacts: group.contacts + row.contacts });
  }
  return [...groups.values()].sort((a, b) => b.views - a.views || b.contacts - a.contacts);
}
const isoDay = (day: Date) => day.toISOString().slice(0, 10);
/** Instantes que abarcan esos días completos en Suiza (el final no se incluye). */
const bounds = (from: string, to: string) => [rangeStart(from), rangeStart(addDays(to, 1))] as const;
