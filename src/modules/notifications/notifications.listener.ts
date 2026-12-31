import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { NotificationType } from '../../generated/prisma/client';
import {
  DomainEvents, PropertyCheckClosedEvent, PropertyExpiringEvent, PropertySensitiveEditEvent, PropertyReportedEvent, PropertyReportResolvedEvent, PropertyReviewedEvent, PropertyStatusChangedByAdminEvent, PropertySubmittedEvent,
  PropertyWithdrawnEvent,
  VerificationReviewedEvent,
} from '../../common/events/domain-events';
import type { OutboxEventMeta } from '../outbox/outbox.relay';
import { NotificationsDelivery } from './notifications-delivery.service';
import { NotificationsService, type ResolvableType } from './notifications.service';

const PROPERTY_TYPES: Record<PropertyReviewedEvent['decision'], NotificationType> = {
  approve: NotificationType.property_accepted,
  reject: NotificationType.property_rejected,
  request_changes: NotificationType.property_changes_requested,
};

const VERIFICATION_TYPES: Record<VerificationReviewedEvent['decision'], NotificationType> = {
  approve: NotificationType.verification_approved,
  reject: NotificationType.verification_rejected,
  request_changes: NotificationType.verification_changes_requested,
  suspend: NotificationType.verification_suspended,
};

/** Los errores se propagan al relay del outbox, que reintenta el evento. */
const CONSUMER = { suppressErrors: false } as const;

function requireMeta(meta: OutboxEventMeta | undefined): OutboxEventMeta {
  if (!meta?.eventId) throw new Error('Los eventos de dominio deben llegar por el outbox (falta eventId).');
  return meta;
}

/**
 * Consumidor de eventos de dominio: los convierte en notificaciones (bandeja) y las entrega
 * en tiempo real y por push. Idempotente: un evento reprocesado no duplica avisos.
 */
@Injectable()
export class NotificationsListener {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly delivery: NotificationsDelivery,
  ) {}

  @OnEvent(DomainEvents.PropertyReviewed, CONSUMER)
  async onPropertyReviewed(event: PropertyReviewedEvent, meta?: OutboxEventMeta): Promise<void> {
    const { eventId } = requireMeta(meta);
    const created = await this.notifications.createForEvent([event.ownerId], {
      eventId,
      type: PROPERTY_TYPES[event.decision],
      propertyId: event.propertyId,
      // El comentario de la revisión se muestra en el detalle de la notificación.
      params: { propertyTitle: event.propertyTitle, ...(event.note ? { feedback: event.note } : {}) },
    });
    await this.delivery.deliver(created);
    // Ya revisado: el aviso deja de requerir acción para el resto de administradores.
    await this.resolve(NotificationType.property_submitted, event.propertyId);
  }

  /** Un administrador pausó o reactivó el anuncio. */
  @OnEvent(DomainEvents.PropertyStatusChangedByAdmin, CONSUMER)
  async onPropertyStatusChangedByAdmin(event: PropertyStatusChangedByAdminEvent, meta?: OutboxEventMeta): Promise<void> {
    const { eventId } = requireMeta(meta);
    const created = await this.notifications.createForEvent([event.ownerId], {
      eventId,
      type: event.action === 'pause' ? NotificationType.property_paused : NotificationType.property_reactivated,
      propertyId: event.propertyId,
      params: { propertyTitle: event.propertyTitle, ...(event.note ? { feedback: event.note } : {}) },
    });
    await this.delivery.deliver(created);
  }

  /** Aviso a los administradores: hay un anuncio pendiente de revisar. */
  @OnEvent(DomainEvents.PropertySubmitted, CONSUMER)
  async onPropertySubmitted(event: PropertySubmittedEvent, meta?: OutboxEventMeta): Promise<void> {
    const { eventId } = requireMeta(meta);
    const created = await this.notifications.createForEvent(await this.notifications.adminIds(), {
      eventId,
      type: NotificationType.property_submitted,
      propertyId: event.propertyId,
      params: { propertyTitle: event.propertyTitle },
    });
    await this.delivery.deliver(created);
  }

  /** El anunciante retiró el anuncio de la revisión: el aviso a administración queda resuelto. */
  @OnEvent(DomainEvents.PropertyWithdrawn, CONSUMER)
  async onPropertyWithdrawn(event: PropertyWithdrawnEvent, meta?: OutboxEventMeta): Promise<void> {
    requireMeta(meta);
    await this.resolve(NotificationType.property_submitted, event.propertyId);
  }

  @OnEvent(DomainEvents.PropertyExpiring, CONSUMER)
  async onPropertyExpiring(event: PropertyExpiringEvent, meta?: OutboxEventMeta): Promise<void> {
    const { eventId } = requireMeta(meta);
    const created = await this.notifications.createForEvent([event.ownerId], {
      eventId,
      type: NotificationType.property_expiring,
      propertyId: event.propertyId,
      params: { propertyTitle: event.propertyTitle },
    });
    await this.delivery.deliver(created);
  }

  /** Aviso a los administradores: un anuncio tiene denuncias por revisar (uno por caso, no por denuncia). */
  @OnEvent(DomainEvents.PropertyReported, CONSUMER)
  async onPropertyReported(event: PropertyReportedEvent, meta?: OutboxEventMeta): Promise<void> {
    const { eventId } = requireMeta(meta);
    const created = await this.notifications.createForEvent(await this.notifications.adminIds(), {
      eventId,
      type: NotificationType.property_reported,
      propertyId: event.propertyId,
      params: { propertyTitle: event.propertyTitle },
    });
    await this.delivery.deliver(created);
  }

  /** Aviso a los administradores: un anuncio aprobado cambió de contacto o bajó mucho de precio. */
  @OnEvent(DomainEvents.PropertySensitiveEdit, CONSUMER)
  async onPropertySensitiveEdit(event: PropertySensitiveEditEvent, meta?: OutboxEventMeta): Promise<void> {
    const { eventId } = requireMeta(meta);
    const created = await this.notifications.createForEvent(await this.notifications.adminIds(), {
      eventId,
      type: NotificationType.property_sensitive_edit,
      propertyId: event.propertyId,
      params: { propertyTitle: event.propertyTitle },
    });
    await this.delivery.deliver(created);
  }

  @OnEvent(DomainEvents.PropertyCheckClosed, CONSUMER)
  async onPropertyCheckClosed(event: PropertyCheckClosedEvent, meta?: OutboxEventMeta): Promise<void> {
    requireMeta(meta);
    await this.resolve(NotificationType.property_sensitive_edit, event.propertyId);
  }

  @OnEvent(DomainEvents.PropertyReportResolved, CONSUMER)
  async onPropertyReportResolved(event: PropertyReportResolvedEvent, meta?: OutboxEventMeta): Promise<void> {
    const { eventId } = requireMeta(meta);
    const created = await this.notifications.createForEvent(event.reporterIds, {
      eventId,
      type: event.upheld ? NotificationType.report_upheld : NotificationType.report_dismissed,
      propertyId: event.propertyId,
      params: { propertyTitle: event.propertyTitle },
    });
    await this.delivery.deliver(created);
    await this.resolve(NotificationType.property_reported, event.propertyId);
  }

  private async resolve(type: ResolvableType, propertyId: string): Promise<void> {
    await this.delivery.resolved(type, propertyId, await this.notifications.resolvePending(type, propertyId));
  }

  @OnEvent(DomainEvents.VerificationReviewed, CONSUMER)
  async onVerificationReviewed(event: VerificationReviewedEvent, meta?: OutboxEventMeta): Promise<void> {
    const { eventId } = requireMeta(meta);
    const created = await this.notifications.createForEvent([event.userId], { eventId, type: VERIFICATION_TYPES[event.decision] });
    await this.delivery.deliver(created);
  }
}
