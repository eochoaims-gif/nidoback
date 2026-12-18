import { PlanMode } from '../../generated/prisma/client';

/**
 * Catálogo inicial, idéntico a `PRICING_PLANS` del frontend (src/lib/pricing-plans.ts).
 * Las tarifas son propuestas y no habilitan cobros. Se usa en el seed y en "restablecer".
 */
export const DEFAULT_PLANS = [
  { id: 'private', priceCHF: 79, maxActiveListings: 1, mode: PlanMode.one_time, durationDays: 60, featured: false, active: true, featureKeys: ['feature1', 'feature2', 'feature3', 'feature4'], sortOrder: 1 },
  { id: 'starter', priceCHF: 149, maxActiveListings: 10, mode: PlanMode.monthly, durationDays: null, featured: false, active: true, featureKeys: ['feature1', 'feature2', 'feature3', 'feature4'], sortOrder: 2 },
  { id: 'business', priceCHF: 299, maxActiveListings: 40, mode: PlanMode.monthly, durationDays: null, featured: true, active: true, featureKeys: ['feature1', 'feature2', 'feature3', 'feature4', 'feature5'], sortOrder: 3 },
  { id: 'enterprise', priceCHF: 599, maxActiveListings: 100, mode: PlanMode.monthly, durationDays: null, featured: false, active: true, featureKeys: ['feature1', 'feature2', 'feature3', 'feature4', 'feature5'], sortOrder: 4 },
] as const;

/** Compatibilidad con identificadores antiguos guardados en el navegador. */
export const LEGACY_PLAN_IDS: Record<string, string> = {
  per_listing: 'private',
  monthly_individual: 'starter',
  monthly_agency: 'business',
};
