import { AdvertiserKind, PropertyStatus, ServiceKind, VerificationStatus } from '../../generated/prisma/client';
import { type BuyerProfile, ineligibleReason, type TargetProperty } from './service-eligibility';

const now = new Date('2026-12-26T10:00:00Z');
const future = new Date('2027-01-26T10:00:00Z');
const service = (kind: ServiceKind, extra: object = {}) => ({ kind, advertiserKinds: [], planIds: [], ...extra });
const profile: BuyerProfile = { kind: AdvertiserKind.owner, verificationStatus: VerificationStatus.approved, planId: 'private', plan: { active: true } };
const property: TargetProperty = { status: PropertyStatus.published, expiresAt: future, featured: false, featuredUntil: null };
const reason = (kind: ServiceKind, target: Partial<TargetProperty> | null = {}, buyer: Partial<BuyerProfile> | null = {}, extra: object = {}) =>
  ineligibleReason(service(kind, extra), buyer && { ...profile, ...buyer }, target && { ...property, ...target }, now);

describe('ineligibleReason', () => {
  it.each(Object.values(ServiceKind))('%s: se puede con la cuenta verificada y el anuncio publicado', (kind) => {
    expect(reason(kind)).toBeNull();
    expect(reason(kind, null)).toBeNull();
  });

  it('exige la cuenta verificada', () => {
    expect(reason(ServiceKind.featured_listing, {}, null)).toBe('verification_required');
    for (const verificationStatus of Object.values(VerificationStatus).filter((status) => status !== 'approved')) {
      expect(reason(ServiceKind.featured_listing, {}, { verificationStatus })).toBe('verification_required');
    }
  });

  it('respeta a quién se ofrece', () => {
    const agencies = { advertiserKinds: [AdvertiserKind.agency] };
    expect(reason(ServiceKind.featured_listing, {}, {}, agencies)).toBe('service_not_eligible');
    expect(reason(ServiceKind.featured_listing, {}, { kind: null }, agencies)).toBe('service_not_eligible');
    expect(reason(ServiceKind.featured_listing, {}, { kind: 'agency' }, agencies)).toBeNull();
    expect(reason(ServiceKind.featured_listing, {}, {}, { planIds: ['business'] })).toBe('service_not_eligible');
    expect(reason(ServiceKind.featured_listing, {}, { planId: null }, { planIds: ['business'] })).toBe('service_not_eligible');
    expect(reason(ServiceKind.featured_listing, {}, {}, { planIds: ['business', 'private'] })).toBeNull();
  });

  it('la plaza adicional necesita un plan activo', () => {
    expect(reason(ServiceKind.extra_listing, null, { planId: null, plan: null })).toBe('plan_required');
    expect(reason(ServiceKind.extra_listing, null, { plan: { active: false } })).toBe('plan_required');
  });

  it.each(Object.values(PropertyStatus))('anuncio en estado %s', (status) => {
    expect(reason(ServiceKind.featured_listing, { status })).toBe(status === 'published' ? null : 'property_not_published');
    expect(reason(ServiceKind.listing_renewal, { status })).toBe(['published', 'paused'].includes(status) ? null : 'property_not_published');
  });

  it('no vende nada para un anuncio vencido, aunque la tarea diaria no lo haya marcado', () => {
    expect(reason(ServiceKind.listing_renewal, { expiresAt: now })).toBe('property_not_published');
    expect(reason(ServiceKind.featured_listing, { expiresAt: now })).toBe('property_not_published');
  });

  it('no renueva lo que no caduca, ni destaca lo destacado sin fecha de fin', () => {
    expect(reason(ServiceKind.listing_renewal, { expiresAt: null })).toBe('property_without_expiry');
    expect(reason(ServiceKind.featured_listing, { featured: true })).toBe('already_featured');
    expect(reason(ServiceKind.featured_listing, { featured: true, featuredUntil: future })).toBeNull();
  });
});
