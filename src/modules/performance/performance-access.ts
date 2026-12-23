import { ForbiddenException } from '@nestjs/common';
import { PlanMode, type Plan } from '../../generated/prisma/client';
import type { PerformanceDays, PerformanceTotals } from './performance-period';

export interface PerformanceAccessDto {
  /** Plan activo; null si no tiene. */
  plan: string | null;
  allowedDays: PerformanceDays[];
  /** Comparación con el periodo anterior (`previous`). */
  comparison: boolean;
  contactRate: boolean;
  /** Evolución diaria del conjunto (`daily` del resumen). */
  daily: boolean;
  /** Desglose por WhatsApp, teléfono y correo. */
  channels: boolean;
  /** Detalle diario de cada anuncio (`/properties/:id`). */
  propertyDaily: boolean;
}

type Level = Omit<PerformanceAccessDto, 'plan'>;

const BASIC: Level = { allowedDays: [7, 30], comparison: false, contactRate: false, daily: false, channels: false, propertyDaily: false };
const STANDARD: Level = { allowedDays: [7, 30, 90], comparison: true, contactRate: true, daily: true, channels: false, propertyDaily: false };
const FULL: Level = { allowedDays: [7, 30, 90, 365], comparison: true, contactRate: true, daily: true, channels: true, propertyDaily: true };

const LEVEL_BY_PLAN: Record<string, Level> = { private: BASIC, starter: STANDARD, business: FULL, enterprise: FULL };

/**
 * Qué estadísticas incluye cada plan. La medición es igual para todos, así que al cambiar de plan se ven también
 * los datos anteriores. Los planes creados por administración: mensuales como `starter`, de pago único como `private`.
 */
export function performanceAccess(plan: Pick<Plan, 'id' | 'active' | 'mode'> | null): PerformanceAccessDto {
  if (!plan?.active) return { plan: null, ...BASIC };
  return { plan: plan.id, ...(LEVEL_BY_PLAN[plan.id] ?? (plan.mode === PlanMode.monthly ? STANDARD : BASIC)) };
}

export function assertIncluded(included: boolean): void {
  if (!included) throw new ForbiddenException({ code: 'PLAN_FEATURE_UNAVAILABLE', message: 'Su plan no incluye estas estadísticas.' });
}

/** Totales tal como los ve el plan: lo que no incluye llega como null, nunca con el dato. */
export type VisibleTotals = { [K in keyof PerformanceTotals]: K extends 'views' | 'contacts' ? number : number | null };

export function visibleTotals(totals: PerformanceTotals, access: PerformanceAccessDto): VisibleTotals {
  return {
    ...totals,
    ...(access.channels ? {} : { whatsapp: null, phone: null, email: null }),
    contactRate: access.contactRate ? totals.contactRate : null,
  };
}
