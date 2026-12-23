import { addDays, swissDay } from '../../common/utils/date-range';

export const PERFORMANCE_DAYS = [7, 30, 90, 365] as const;
export type PerformanceDays = (typeof PERFORMANCE_DAYS)[number];

/** Contadores que se suman por día. */
export const METRICS = ['views', 'contacts', 'whatsapp', 'phone', 'email'] as const;
export type Metric = (typeof METRICS)[number];
export type Counters = Record<Metric, number>;

export interface PerformanceTotals extends Counters {
  /** Visitantes que contactaron / visitas (0–1); null sin visitas. */
  contactRate: number | null;
}

export interface PerformancePeriod {
  days: PerformanceDays;
  from: string;
  /** Hoy: es un día incompleto. */
  to: string;
  previousFrom: string;
  previousTo: string;
  timeZone: 'Europe/Zurich';
}

export function periodOf(days: PerformanceDays, now = new Date()): PerformancePeriod {
  const to = swissDay(now);
  const from = addDays(to, 1 - days);
  return { days, from, to, previousFrom: addDays(from, -days), previousTo: addDays(from, -1), timeZone: 'Europe/Zurich' };
}

export function daysOf(period: PerformancePeriod): string[] {
  return Array.from({ length: period.days }, (_, index) => addDays(period.from, index));
}

/** El periodo anterior solo sirve para comparar si se midió entero. */
export function isComparable(period: PerformancePeriod, measuredSince: string | null): boolean {
  return measuredSince !== null && measuredSince <= period.previousFrom;
}

export function toTotals(counters: Partial<Record<Metric, number | null>> | null | undefined): PerformanceTotals {
  const totals = Object.fromEntries(METRICS.map((metric) => [metric, counters?.[metric] ?? 0])) as Counters;
  return { ...totals, contactRate: totals.views ? Math.round((totals.contacts / totals.views) * 10_000) / 10_000 : null };
}
