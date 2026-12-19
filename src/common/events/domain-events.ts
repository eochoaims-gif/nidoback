import type { PropertyStatus, VerificationStatus } from '../../generated/prisma/client';

/**
 * Eventos de dominio (patrón Observer con @nestjs/event-emitter).
 * Los módulos emisores no conocen a sus consumidores (p. ej., notificaciones).
 */
export const DomainEvents = {
  PropertyReviewed: 'property.reviewed',
  PropertyExpiring: 'property.expiring',
  PropertySubmitted: 'property.submitted',
  VerificationReviewed: 'advertiser.verification.reviewed',
} as const;

export type PropertyReviewDecision = 'approve' | 'reject' | 'request_changes';

/** El anunciante envía un anuncio a revisión: se avisa a los administradores. */
export class PropertySubmittedEvent {
  constructor(
    readonly propertyId: string,
    readonly ownerId: string,
    readonly propertyTitle: string,
  ) {}
}

export class PropertyReviewedEvent {
  constructor(
    readonly propertyId: string,
    readonly ownerId: string,
    readonly propertyTitle: string,
    readonly decision: PropertyReviewDecision,
    readonly status: PropertyStatus,
  ) {}
}

export class PropertyExpiringEvent {
  constructor(
    readonly propertyId: string,
    readonly ownerId: string,
    readonly propertyTitle: string,
    readonly expiresAt: Date,
  ) {}
}

export type VerificationReviewDecision = 'approve' | 'reject' | 'request_changes' | 'suspend';

export class VerificationReviewedEvent {
  constructor(
    readonly userId: string,
    readonly decision: VerificationReviewDecision,
    readonly status: VerificationStatus,
  ) {}
}
