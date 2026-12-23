import { Injectable, NotFoundException } from '@nestjs/common';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { MediaKind, Prisma, type PropertyStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FilesService } from '../storage/files.service';
import type { PropertiesPerformanceQueryDto } from './dto/performance.dto';
import { assertIncluded, performanceAccess, visibleTotals, type PerformanceAccessDto, type VisibleTotals } from './performance-access';
import {
  daysOf, isComparable, periodOf, toTotals, type Counters, type PerformanceDays, type PerformancePeriod,
} from './performance-period';

const SUM = { views: true, contacts: true, whatsapp: true, phone: true, email: true } as const;

const propertySelect = {
  id: true, slug: true, title: true, city: true, status: true, publishedAt: true,
  media: { where: { kind: MediaKind.image }, orderBy: { position: 'asc' }, take: 1, select: { externalUrl: true, file: { select: { storageKey: true, visibility: true } } } },
  _count: { select: { favorites: true } },
} satisfies Prisma.PropertySelect;
type PropertyRow = Prisma.PropertyGetPayload<{ select: typeof propertySelect }>;

export interface PerformancePropertyDto {
  id: string;
  slug: string;
  title: string;
  city: string;
  status: PropertyStatus;
  thumbnailUrl: string | null;
  publishedAt: string | null;
}

interface PerformanceBase {
  access: PerformanceAccessDto;
  period: PerformancePeriod;
  /** Primer día con mediciones en Nido; null si todavía no hay ninguna. */
  measuredSince: string | null;
  totals: VisibleTotals;
  /** null si el plan no lo incluye o el periodo anterior no se midió entero. */
  previous: VisibleTotals | null;
  /** Guardados actuales, no del periodo. */
  favorites: number;
}

export interface PerformanceOverviewDto extends PerformanceBase {
  /** null si el plan no la incluye. */
  daily: { date: string; views: number; contacts: number }[] | null;
}

export interface PropertyPerformanceDto extends PerformanceBase {
  property: PerformancePropertyDto;
  daily: ({ date: string } & Counters)[];
}

export interface PropertyPerformanceItemDto extends PerformancePropertyDto {
  totals: VisibleTotals;
  previous: VisibleTotals | null;
  favorites: number;
}

export interface PropertiesPerformanceDto extends Paginated<PropertyPerformanceItemDto> {
  access: PerformanceAccessDto;
}

/**
 * Rendimiento de los anuncios propios que se han publicado alguna vez. Uno ajeno responde 404 (evita IDOR).
 * Aplica los límites del plan: 403 PLAN_FEATURE_UNAVAILABLE si se pide algo no incluido.
 */
@Injectable()
export class PerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  async overview(ownerId: string, days: PerformanceDays): Promise<PerformanceOverviewDto> {
    const access = await this.accessOf(ownerId, days);
    const property = { ownerId, publishedAt: { not: null } };
    const [base, favorites] = await Promise.all([this.measure({ property }, days, access), this.prisma.favorite.count({ where: { property } })]);
    return { ...base, favorites, daily: access.daily ? base.daily.map(({ date, views, contacts }) => ({ date, views, contacts })) : null };
  }

  async property(ownerId: string, id: string, days: PerformanceDays): Promise<PropertyPerformanceDto> {
    const access = await this.accessOf(ownerId, days);
    assertIncluded(access.propertyDaily);
    const row = await this.prisma.property.findFirst({ where: { id, ownerId, publishedAt: { not: null } }, select: propertySelect });
    if (!row) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
    return { property: this.toProperty(row), ...(await this.measure({ propertyId: id }, days, access)), favorites: row._count.favorites };
  }

  /** El orden depende de sumas del periodo: se ordena en memoria (los anuncios de una cuenta están limitados por su plan). */
  async properties(ownerId: string, query: PropertiesPerformanceQueryDto): Promise<PropertiesPerformanceDto> {
    const access = await this.accessOf(ownerId, query.days);
    // Ordenar por la tasa la revelaría aunque no se devuelva.
    assertIncluded(query.sort !== 'contactRate' || access.contactRate);
    const period = periodOf(query.days);
    const where: Prisma.PropertyWhereInput = {
      ownerId,
      publishedAt: { not: null },
      ...(query.status?.length ? { status: { in: query.status } } : {}),
      ...(query.q ? { OR: [{ title: { contains: query.q, mode: 'insensitive' } }, { city: { contains: query.q, mode: 'insensitive' } }] } : {}),
    };
    const byProperty = async (from: string, to: string) => {
      const rows = await this.prisma.propertyDailyStat.groupBy({ by: ['propertyId'], where: { property: where, day: between(from, to) }, _sum: SUM });
      return new Map(rows.map((row) => [row.propertyId, row._sum]));
    };
    const [ranking, current, measuredSince] = await Promise.all([
      this.prisma.property.findMany({ where, select: { id: true, title: true, _count: { select: { favorites: true } } } }),
      byProperty(period.from, period.to),
      this.measuredSince(),
    ]);

    const direction = query.order === 'asc' ? 1 : -1;
    const sorted = ranking
      .map((row) => ({ id: row.id, title: row.title, favorites: row._count.favorites, totals: toTotals(current.get(row.id)) }))
      .sort((a, b) => {
        const byTitle = a.title.localeCompare(b.title, 'es') || a.id.localeCompare(b.id);
        if (query.sort === 'title') return byTitle * direction;
        const [left, right] = query.sort === 'favorites' ? [a.favorites, b.favorites] : [a.totals[query.sort], b.totals[query.sort]];
        if (left === null || right === null) return left === right ? byTitle : left === null ? 1 : -1;
        return (left - right) * direction || byTitle;
      });
    const page = sorted.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);

    const [rows, previous] = await Promise.all([
      this.prisma.property.findMany({ where: { id: { in: page.map(({ id }) => id) } }, select: propertySelect }),
      access.comparison && isComparable(period, measuredSince) ? byProperty(period.previousFrom, period.previousTo) : null,
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const items = page.flatMap(({ id, totals, favorites }) => {
      const row = byId.get(id);
      return row ? [{ ...this.toProperty(row), totals: visibleTotals(totals, access), previous: previous && visibleTotals(toTotals(previous.get(id)), access), favorites }] : [];
    });
    return { access, ...paginate(items, sorted.length, query.page, query.pageSize) };
  }

  private async accessOf(ownerId: string, days: PerformanceDays): Promise<PerformanceAccessDto> {
    const profile = await this.prisma.advertiserProfile.findUnique({
      where: { userId: ownerId },
      select: { plan: { select: { id: true, active: true, mode: true } } },
    });
    const access = performanceAccess(profile?.plan ?? null);
    assertIncluded(access.allowedDays.includes(days));
    return access;
  }

  private async measure(where: Prisma.PropertyDailyStatWhereInput, days: PerformanceDays, access: PerformanceAccessDto) {
    const period = periodOf(days);
    const [rows, previous, measuredSince] = await Promise.all([
      this.prisma.propertyDailyStat.groupBy({ by: ['day'], where: { ...where, day: between(period.from, period.to) }, _sum: SUM }),
      this.prisma.propertyDailyStat.aggregate({ where: { ...where, day: between(period.previousFrom, period.previousTo) }, _sum: SUM }),
      this.measuredSince(),
    ]);
    const byDay = new Map(rows.map((row) => [isoDay(row.day), row._sum]));
    const daily = daysOf(period).map((date) => {
      const { contactRate: _rate, ...counters } = toTotals(byDay.get(date));
      return { date, ...counters };
    });
    const sum = (metric: keyof Counters) => daily.reduce((total, row) => total + row[metric], 0);
    const totals = toTotals({ views: sum('views'), contacts: sum('contacts'), whatsapp: sum('whatsapp'), phone: sum('phone'), email: sum('email') });
    return {
      access,
      period,
      measuredSince,
      totals: visibleTotals(totals, access),
      previous: access.comparison && isComparable(period, measuredSince) ? visibleTotals(toTotals(previous._sum), access) : null,
      daily,
    };
  }

  private async measuredSince(): Promise<string | null> {
    const first = await this.prisma.propertyDailyStat.findFirst({ orderBy: { day: 'asc' }, select: { day: true } });
    return first && isoDay(first.day);
  }

  private toProperty(row: PropertyRow): PerformancePropertyDto {
    const image = row.media[0];
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      city: row.city,
      status: row.status,
      thumbnailUrl: image ? (image.file ? this.files.urlFor(image.file) : image.externalUrl) : null,
      publishedAt: row.publishedAt?.toISOString() ?? null,
    };
  }
}

const isoDay = (day: Date) => day.toISOString().slice(0, 10);
const between = (from: string, to: string) => ({ gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) });
