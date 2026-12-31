import type { PropertyStatus, VerificationStatus } from '../../generated/prisma/client';

/**
 * Eventos de dominio. Los módulos los guardan en el outbox (`OutboxService.enqueue`) dentro de
 * la transacción del cambio; `OutboxRelay` los entrega después a los consumidores
 * (`@OnEvent(tipo, { suppressErrors: false })`, que reciben `(payload, OutboxEventMeta)`).
 * Los emisores no conocen a sus consumidores (p. ej., notificaciones).
 *
 * El payload se guarda como JSON: las fechas llegan a los consumidores como texto ISO.
 */
export const DomainEvents = {
  PropertyReviewed: 'property.reviewed',
  PropertyStatusChangedByAdmin: 'property.status_changed_by_admin',
  PropertyExpiring: 'property.expiring',
  PropertySubmitted: 'property.submitted',
  PropertyWithdrawn: 'property.withdrawn',
  VerificationReviewed: 'advertiser.verification.reviewed',
  PropertyReported: 'property.reported',
  PropertyReportResolved: 'property.report_resolved',
  PropertySensitiveEdit: 'property.sensitive_edit',
  PropertyCheckClosed: 'property.check_closed',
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

/** El anunciante retira un anuncio de la revisión antes de que se decida. */
export class PropertyWithdrawnEvent {
  constructor(
    readonly propertyId: string,
    readonly ownerId: string,
  ) {}
}

export class PropertyReviewedEvent {
  constructor(
    readonly propertyId: string,
    readonly ownerId: string,
    readonly propertyTitle: string,
    readonly decision: PropertyReviewDecision,
    readonly status: PropertyStatus,
    /** Comentario de administración al rechazar o pedir cambios. */
    readonly note: string | null = null,
  ) {}
}

export type PropertyAdminStatusAction = 'pause' | 'reactivate';

/** Un administrador pausa o reactiva un anuncio ya publicado: se avisa al anunciante. */
export class PropertyStatusChangedByAdminEvent {
  constructor(
    readonly propertyId: string,
    readonly ownerId: string,
    readonly propertyTitle: string,
    readonly action: PropertyAdminStatusAction,
    readonly note: string | null = null,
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

/** Primera denuncia pendiente de un anuncio: se avisa a los administradores. */
export class PropertyReportedEvent {
  constructor(
    readonly propertyId: string,
    readonly propertyTitle: string,
  ) {}
}

/** Un anuncio aprobado cambió de contacto o bajó mucho de precio: se avisa a los administradores. */
export class PropertySensitiveEditEvent {
  constructor(
    readonly propertyId: string,
    readonly propertyTitle: string,
  ) {}
}

/** Ya no hay cambios por comprobar en el anuncio. */
export class PropertyCheckClosedEvent {
  constructor(readonly propertyId: string) {}
}

/** Un administrador resolvió las denuncias de un anuncio: se avisa a quienes denunciaron con su cuenta. */
export class PropertyReportResolvedEvent {
  constructor(
    readonly propertyId: string,
    readonly propertyTitle: string,
    readonly upheld: boolean,
    readonly reporterIds: string[],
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
