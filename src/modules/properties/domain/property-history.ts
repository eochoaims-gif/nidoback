import { PropertyStatus, type Prisma } from '../../../generated/prisma/client';

/** Acciones del historial de un anuncio (contrato de administración de propiedades, sección 4). */
export type PropertyHistoryAction =
  | 'submitted' | 'withdrawn' | 'approved' | 'rejected' | 'changes_requested'
  | 'paused' | 'reactivated' | 'expired' | 'featured' | 'unfeatured' | 'owner_status';

export interface PropertyHistoryEntry {
  propertyId: string;
  /** null = sistema (tareas programadas). */
  actorId: string | null;
  action: PropertyHistoryAction;
  fromStatus: PropertyStatus;
  toStatus: PropertyStatus;
  note?: string | null;
  bulkId?: string | null;
}

/** Registra los cambios. Llamar siempre con la transacción del cambio que se registra. */
export async function recordPropertyHistory(tx: Prisma.TransactionClient, ...entries: PropertyHistoryEntry[]): Promise<void> {
  if (entries.length) await tx.propertyStatusHistory.createMany({ data: entries });
}

/** Acción que corresponde a un cambio de estado hecho por el propio anunciante. */
export function ownerHistoryAction(from: PropertyStatus, to: PropertyStatus): PropertyHistoryAction {
  if (to === PropertyStatus.in_review) return 'submitted';
  if (from === PropertyStatus.in_review && to === PropertyStatus.draft) return 'withdrawn';
  if (to === PropertyStatus.paused) return 'paused';
  if (from === PropertyStatus.paused && to === PropertyStatus.published) return 'reactivated';
  return 'owner_status';
}

/** Pausa todos los anuncios publicados de un anunciante (cuenta bloqueada o suspendida) y lo registra. */
export async function pausePublishedByAdmin(
  tx: Prisma.TransactionClient,
  ownerId: string,
  adminId: string,
  note: string | null,
): Promise<void> {
  const paused = await tx.property.updateManyAndReturn({
    where: { ownerId, status: PropertyStatus.published },
    data: { status: PropertyStatus.paused },
    select: { id: true },
  });
  await recordPropertyHistory(
    tx,
    ...paused.map(({ id }): PropertyHistoryEntry => ({
      propertyId: id, actorId: adminId, action: 'paused', fromStatus: PropertyStatus.published, toStatus: PropertyStatus.paused, note,
    })),
  );
}
