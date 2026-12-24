import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AdminPageQueryDto } from '../../common/dto/pagination.dto';
import { Trim } from '../../common/utils/transformers';
import type { PropertyStatus } from '../../generated/prisma/client';
import { PERFORMANCE_DAYS, type Counters, type PerformanceDays, type PerformancePeriod, type PerformanceTotals } from '../performance/performance-period';
import type { ListingOperationCode, PropertyTypeCode } from '../properties/contract-codes';

export const ANALYTICS_SORTS = ['views', 'contacts', 'contactRate', 'favorites', 'title'] as const;
export type AnalyticsSort = (typeof ANALYTICS_SORTS)[number];

/** Hechos de la plataforma que se cuentan por día. */
export const ACTIVITY_METRICS = ['newUsers', 'verifiedAdvertisers', 'submitted', 'approved', 'reports'] as const;
export type ActivityMetric = (typeof ACTIVITY_METRICS)[number];

export class AnalyticsPropertiesQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ enum: PERFORMANCE_DAYS, default: 30, description: 'Días del periodo, hoy incluido.' })
  @IsOptional()
  @Type(() => Number)
  @IsIn(PERFORMANCE_DAYS)
  days: PerformanceDays = 30;

  @ApiPropertyOptional({ enum: ANALYTICS_SORTS, default: 'views' })
  @IsOptional()
  @IsIn(ANALYTICS_SORTS)
  sort: AnalyticsSort = 'views';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'desc';

  @ApiPropertyOptional({ description: 'Busca en el título y la ciudad del anuncio y en el nombre y correo del anunciante.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  q?: string;
}

export interface AdminAnalyticsDto {
  period: PerformancePeriod;
  audience: {
    /** Primer día con visitas medidas; null si todavía no hay ninguna. */
    measuredSince: string | null;
    totals: PerformanceTotals;
    /** null si el periodo anterior no se midió entero. */
    previous: PerformanceTotals | null;
    /** Reparto del periodo según los datos actuales del anuncio; solo grupos con visitas o contactos, de más a menos visitas. */
    byOperation: { operation: ListingOperationCode; views: number; contacts: number }[];
    /** `type` es null si el anuncio no tiene tipo. */
    byPropertyType: { type: PropertyTypeCode | null; views: number; contacts: number }[];
  };
  activity: {
    totals: Record<ActivityMetric, number>;
    /** Cada valor es null si no hay registros de todo el periodo anterior. */
    previous: Record<ActivityMetric, number | null>;
  };
  /** Un elemento por día, también los días a cero. */
  daily: ({ date: string } & Counters & Record<ActivityMetric, number>)[];
  review: {
    /** Decisiones tomadas en el periodo. */
    decided: number;
    /** Suman `decided`. */
    decisions: { approved: number; rejected: number; changesRequested: number };
    /** Mediana de horas entre el envío y la decisión; null sin decisiones. */
    medianHours: number | null;
    /** Ahora mismo, no del periodo. */
    pending: number;
    /** La cola actual por horas desde el último envío; suman `pending`. `unknown`: sin envío registrado. */
    pendingAge: { under1d: number; d1to3: number; d3to7: number; over7d: number; unknown: number };
    oldestPendingAt: string | null;
  };
  /** Las 10 ciudades con más visitas en el periodo. `listings`: anuncios publicados ahora. */
  cities: { city: string; listings: number; views: number; contacts: number; contactRate: number | null }[];
}

export interface AnalyticsPropertyDto {
  id: string;
  slug: string;
  title: string;
  city: string;
  status: PropertyStatus;
  owner: { id: string; name: string };
  totals: PerformanceTotals;
  /** Guardados actuales, no del periodo. */
  favorites: number;
}
