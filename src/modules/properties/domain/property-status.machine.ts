import { Operation, type Property, PropertyStatus } from '../../../generated/prisma/client';
import { LIVE_STATUSES, type PropertyEditing } from './live-edit.policy';
import { isEditedSinceSuspension } from './suspended-edit';

/** Quién solicita el cambio de estado. `system` = tareas programadas (vencimientos). */
export type StatusActor = 'owner' | 'admin' | 'system';

interface Transition {
  from: PropertyStatus;
  to: PropertyStatus;
  actors: readonly StatusActor[];
  /** Condición adicional según la operación del anuncio. */
  allowedFor?: (operation: Operation) => boolean;
}

/**
 * Patrón State Machine: única fuente de verdad del ciclo de vida de un anuncio.
 * Refleja `getAdvertiserStatusActions` del frontend, pero separa las decisiones de moderación
 * (solo administradores) de las acciones del anunciante.
 */
const TRANSITIONS: readonly Transition[] = [
  { from: PropertyStatus.draft, to: PropertyStatus.in_review, actors: ['owner'] },
  { from: PropertyStatus.in_review, to: PropertyStatus.draft, actors: ['owner', 'admin'] }, // retirar / pedir cambios
  { from: PropertyStatus.in_review, to: PropertyStatus.published, actors: ['admin'] },
  { from: PropertyStatus.in_review, to: PropertyStatus.rejected, actors: ['admin'] },
  { from: PropertyStatus.published, to: PropertyStatus.paused, actors: ['owner'] },
  { from: PropertyStatus.published, to: PropertyStatus.draft, actors: ['owner'] }, // retirarlo para cambiar datos que exigen revisión
  { from: PropertyStatus.published, to: PropertyStatus.suspended, actors: ['admin'] },
  { from: PropertyStatus.published, to: PropertyStatus.sold, actors: ['owner'], allowedFor: (op) => op !== Operation.arriendo },
  { from: PropertyStatus.published, to: PropertyStatus.rented, actors: ['owner'], allowedFor: (op) => op !== Operation.venta },
  { from: PropertyStatus.published, to: PropertyStatus.expired, actors: ['system'] },
  { from: PropertyStatus.paused, to: PropertyStatus.published, actors: ['owner'] },
  { from: PropertyStatus.paused, to: PropertyStatus.draft, actors: ['owner'] }, // editar y volver a enviar
  { from: PropertyStatus.paused, to: PropertyStatus.expired, actors: ['system'] },
  // Suspendido por administración: el anunciante nunca lo publica directamente, solo lo corrige y lo envía a revisión.
  { from: PropertyStatus.suspended, to: PropertyStatus.in_review, actors: ['owner'] },
  { from: PropertyStatus.suspended, to: PropertyStatus.draft, actors: ['owner'] },
  { from: PropertyStatus.suspended, to: PropertyStatus.published, actors: ['admin'] },
  // Reenviar un rechazado exige haber cambiado algo (`editedSinceRejection`).
  { from: PropertyStatus.rejected, to: PropertyStatus.in_review, actors: ['owner'] },
  { from: PropertyStatus.rejected, to: PropertyStatus.draft, actors: ['owner'] },
  { from: PropertyStatus.expired, to: PropertyStatus.draft, actors: ['owner'] },
];

/** Estados en los que el anunciante puede editar todo el contenido del anuncio. */
export const EDITABLE_STATUSES: readonly PropertyStatus[] = [
  PropertyStatus.draft, PropertyStatus.suspended, PropertyStatus.rejected, PropertyStatus.expired,
];

/** Estados que consumen cupo del plan (`maxActiveListings`). Un anuncio suspendido no: al enviarlo a revisión se comprueba de nuevo. */
export const QUOTA_STATUSES: readonly PropertyStatus[] = [PropertyStatus.in_review, PropertyStatus.published, PropertyStatus.paused];

export class PropertyStatusMachine {
  static canTransition(from: PropertyStatus, to: PropertyStatus, actor: StatusActor, operation: Operation): boolean {
    return TRANSITIONS.some(
      (transition) =>
        transition.from === from &&
        transition.to === to &&
        transition.actors.includes(actor) &&
        (transition.allowedFor?.(operation) ?? true),
    );
  }

  static availableTransitions(from: PropertyStatus, actor: StatusActor, operation: Operation): PropertyStatus[] {
    return TRANSITIONS.filter(
      (transition) =>
        transition.from === from && transition.actors.includes(actor) && (transition.allowedFor?.(operation) ?? true),
    ).map((transition) => transition.to);
  }

  /** Lo que puede hacer administración: un anuncio editado tras suspenderlo solo vuelve a publicarse con una revisión. */
  static adminTransitions(property: Pick<Property, 'status' | 'operation' | 'editedSinceSuspension'>): PropertyStatus[] {
    const transitions = this.availableTransitions(property.status, 'admin', property.operation);
    return isEditedSinceSuspension(property) ? transitions.filter((status) => status !== PropertyStatus.published) : transitions;
  }

  static isEditable(status: PropertyStatus): boolean {
    return EDITABLE_STATUSES.includes(status);
  }

  static editing(status: PropertyStatus): PropertyEditing {
    if (this.isEditable(status)) return 'full';
    return LIVE_STATUSES.includes(status) ? 'partial' : 'none';
  }
}
