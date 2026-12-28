import { PlanMode } from '../../generated/prisma/client';

/**
 * Catálogo inicial, idéntico a `PRICING_PLANS` del frontend (src/lib/pricing-plans.ts).
 * Las tarifas son propuestas y no habilitan cobros. Sin precio anual: lo fija el administrador. Se usa en el seed y en "restablecer".
 */
export const DEFAULT_PLANS = [
  { id: 'private', priceCHF: 79, yearlyPriceCHF: null, maxActiveListings: 1, videosPerListing: null, mode: PlanMode.one_time, durationDays: 60, featured: false, active: true, featureKeys: ['feature1', 'feature2', 'feature3', 'feature4'], sortOrder: 1, builtIn: true },
  { id: 'starter', priceCHF: 149, yearlyPriceCHF: null, maxActiveListings: 10, videosPerListing: null, mode: PlanMode.monthly, durationDays: null, featured: false, active: true, featureKeys: ['feature1', 'feature2', 'feature3', 'feature4'], sortOrder: 2, builtIn: true },
  { id: 'business', priceCHF: 299, yearlyPriceCHF: null, maxActiveListings: 40, videosPerListing: null, mode: PlanMode.monthly, durationDays: null, featured: true, active: true, featureKeys: ['feature1', 'feature2', 'feature3', 'feature4', 'feature5'], sortOrder: 3, builtIn: true },
  { id: 'enterprise', priceCHF: 599, yearlyPriceCHF: null, maxActiveListings: 100, videosPerListing: null, mode: PlanMode.monthly, durationDays: null, featured: false, active: true, featureKeys: ['feature1', 'feature2', 'feature3', 'feature4', 'feature5'], sortOrder: 4, builtIn: true },
] as const;

/** Compatibilidad con identificadores antiguos guardados en el navegador. */
export const LEGACY_PLAN_IDS: Record<string, string> = {
  per_listing: 'private',
  monthly_individual: 'starter',
  monthly_agency: 'business',
};
