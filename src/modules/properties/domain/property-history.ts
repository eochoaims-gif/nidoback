import { PropertyStatus, type Prisma } from '../../../generated/prisma/client';
import type { PropertyFieldChange } from './live-edit.policy';
import { recordModeration, type ModerationEntry } from './property-moderation';

/** Acciones del historial de un anuncio (contrato de administración de propiedades, sección 4). */
export const PROPERTY_HISTORY_ACTIONS = [
  'submitted', 'withdrawn', 'approved', 'rejected', 'changes_requested',
  'paused', 'reactivated', 'expired', 'featured', 'unfeatured', 'renewed', 'owner_status', 'edited', 'checked',
] as const;
export type PropertyHistoryAction = (typeof PROPERTY_HISTORY_ACTIONS)[number];

export interface PropertyHistoryEntry {
  propertyId: string;
  /** null = sistema (tareas programadas y servicios comprados). */
  actorId: string | null;
  action: PropertyHistoryAction;
  fromStatus: PropertyStatus;
  toStatus: PropertyStatus;
  note?: string | null;
  bulkId?: string | null;
  /** Solo en `edited`. */
  changes?: PropertyFieldChange[];
}

/** Registra los cambios. Llamar siempre con la transacción del cambio que se registra. */
export async function recordPropertyHistory(tx: Prisma.TransactionClient, ...entries: PropertyHistoryEntry[]): Promise<void> {
  if (!entries.length) return;
  await tx.propertyStatusHistory.createMany({
    data: entries.map(({ changes, ...entry }) => ({ ...entry, ...(changes ? { changes: changes as unknown as Prisma.InputJsonValue } : {}) })),
  });
}

/** Acción que corresponde a un cambio de estado hecho por el propio anunciante. */
export function ownerHistoryAction(from: PropertyStatus, to: PropertyStatus): PropertyHistoryAction {
  if (to === PropertyStatus.in_review) return 'submitted';
  if (from === PropertyStatus.in_review && to === PropertyStatus.draft) return 'withdrawn';
  if (to === PropertyStatus.paused) return 'paused';
  if (from === PropertyStatus.paused && to === PropertyStatus.published) return 'reactivated';
  return 'owner_status';
}

/**
 * Suspende todos los anuncios publicados de un anunciante (cuenta bloqueada o suspendida) y lo registra.
 * `note` queda en el historial (solo administración); `ownerNote` es lo que ve el anunciante.
 * Devuelve los que tenían cambios sensibles por comprobar, para cerrar su aviso (`PropertyCheckClosed`).
 */
export async function suspendPublishedByAdmin(
  tx: Prisma.TransactionClient,
  ownerId: string,
  adminId: string,
  note: string | null,
  ownerNote: string | null,
): Promise<string[]> {
  const suspended = await tx.property.updateManyAndReturn({
    where: { ownerId, status: PropertyStatus.published },
    data: { status: PropertyStatus.suspended, editedSinceSuspension: false },
    select: { id: true, pendingCheckSince: true },
  });
  const pending = suspended.filter((property) => property.pendingCheckSince).map(({ id }) => id);
  if (pending.length) await tx.property.updateMany({ where: { id: { in: pending } }, data: { pendingCheckSince: null, pendingCheckReasons: [] } });
  await recordPropertyHistory(
    tx,
    ...suspended.map(({ id }): PropertyHistoryEntry => ({
      propertyId: id, actorId: adminId, action: 'paused', fromStatus: PropertyStatus.published, toStatus: PropertyStatus.suspended, note,
    })),
  );
  await recordModeration(
    tx,
    ...suspended.map(({ id }): ModerationEntry => ({ propertyId: id, status: PropertyStatus.suspended, note: ownerNote, reviewerId: adminId })),
  );
  return pending;
}
