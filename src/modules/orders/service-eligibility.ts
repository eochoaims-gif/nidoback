import { PropertyStatus, ServiceKind, VerificationStatus, type AdvertiserProfile, type Plan, type Property, type Service } from '../../generated/prisma/client';
import type { IneligibleReason } from './orders.dto';

export type BuyerProfile = Pick<AdvertiserProfile, 'kind' | 'verificationStatus' | 'planId'> & { plan: Pick<Plan, 'active'> | null };
export type TargetProperty = Pick<Property, 'status' | 'expiresAt' | 'featured' | 'featuredUntil'>;

/** Reglas para comprar un servicio. Sin `property` solo se comprueba la cuenta. `null` = se puede. */
export function ineligibleReason(
  service: Pick<Service, 'kind' | 'advertiserKinds' | 'planIds'>,
  profile: BuyerProfile | null,
  property: TargetProperty | null,
  now: Date,
): IneligibleReason | null {
  if (profile?.verificationStatus !== VerificationStatus.approved) return 'verification_required';
  if (service.advertiserKinds.length && (!profile.kind || !service.advertiserKinds.includes(profile.kind))) return 'service_not_eligible';
  if (service.planIds.length && (!profile.planId || !service.planIds.includes(profile.planId))) return 'service_not_eligible';
  if (service.kind === ServiceKind.extra_listing) return profile.plan?.active ? null : 'plan_required';
  if (!property) return null;

  // Vencido, aunque la tarea diaria todavía no lo haya marcado.
  if (property.expiresAt && property.expiresAt <= now) return 'property_not_published';
  if (service.kind === ServiceKind.listing_renewal) {
    if (property.status !== PropertyStatus.published && property.status !== PropertyStatus.paused) return 'property_not_published';
    return property.expiresAt ? null : 'property_without_expiry';
  }
  if (property.status !== PropertyStatus.published) return 'property_not_published';
  return property.featured && !property.featuredUntil ? 'already_featured' : null;
}
