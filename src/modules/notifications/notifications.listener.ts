import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { NotificationType } from '../../generated/prisma/client';
import {
  DomainEvents, PropertyExpiringEvent, PropertyReviewedEvent, PropertySubmittedEvent, VerificationReviewedEvent,
} from '../../common/events/domain-events';
import { NotificationsService } from './notifications.service';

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

/** Observer: transforma eventos de dominio en notificaciones (del anunciante y, en envíos a revisión, de los administradores). */
@Injectable()
export class NotificationsListener {
  private readonly logger = new Logger(NotificationsListener.name);

  constructor(
    private readonly notifications: NotificationsService,
  ) {}

  @OnEvent(DomainEvents.PropertyReviewed, { async: true, suppressErrors: true })
  async onPropertyReviewed(event: PropertyReviewedEvent): Promise<void> {
    await this.safely(() =>
      this.notifications.create({
        userId: event.ownerId,
        type: PROPERTY_TYPES[event.decision],
        propertyId: event.propertyId,
        params: { propertyTitle: event.propertyTitle },
      }),
    );
  }

  /** Aviso a los administradores: hay un anuncio pendiente de revisar. */
  @OnEvent(DomainEvents.PropertySubmitted, { async: true, suppressErrors: true })
  async onPropertySubmitted(event: PropertySubmittedEvent): Promise<void> {
    await this.safely(() =>
      this.notifications.createForAdmins({
        type: NotificationType.property_submitted,
        propertyId: event.propertyId,
        params: { propertyTitle: event.propertyTitle },
      }),
    );
  }

  @OnEvent(DomainEvents.PropertyExpiring, { async: true, suppressErrors: true })
  async onPropertyExpiring(event: PropertyExpiringEvent): Promise<void> {
    await this.safely(() =>
      this.notifications.create({
        userId: event.ownerId,
        type: NotificationType.property_expiring,
        propertyId: event.propertyId,
        params: { propertyTitle: event.propertyTitle },
      }),
    );
  }

  @OnEvent(DomainEvents.VerificationReviewed, { async: true, suppressErrors: true })
  async onVerificationReviewed(event: VerificationReviewedEvent): Promise<void> {
    await this.safely(() => this.notifications.create({ userId: event.userId, type: VERIFICATION_TYPES[event.decision] }));
  }

  private async safely(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (error) {
      // Una notificación fallida nunca debe deshacer la decisión que la originó.
      this.logger.error(`No se pudo crear la notificación: ${String(error)}`);
    }
  }
}

