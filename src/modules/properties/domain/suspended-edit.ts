import { PropertyStatus, type Prisma, type Property } from '../../../generated/prisma/client';
import type { PropertyFieldChange } from './live-edit.policy';
import { recordPropertyHistory } from './property-history';

/** El anunciante cambió el anuncio después de suspenderlo: administración ya no puede reactivarlo sin revisión. */
export const isEditedSinceSuspension = (property: Pick<Property, 'status' | 'editedSinceSuspension'>): boolean =>
  property.status === PropertyStatus.suspended && property.editedSinceSuspension;

/** Deja constancia de una edición en un anuncio suspendido. Llamar con la transacción que lo cambia. */
export async function recordSuspendedEdit(tx: Prisma.TransactionClient, propertyId: string, actorId: string, changes: PropertyFieldChange[]): Promise<void> {
  await tx.property.update({ where: { id: propertyId }, data: { editedSinceSuspension: true } });
  await recordPropertyHistory(tx, {
    propertyId, actorId, action: 'edited', fromStatus: PropertyStatus.suspended, toStatus: PropertyStatus.suspended, changes,
  });
}

/** Archivos: una sola entrada por suspensión, para que subir diez fotos no llene el historial. */
export async function recordSuspendedMediaEdit(tx: Prisma.TransactionClient, propertyId: string, actorId: string): Promise<void> {
  const suspension = await tx.propertyStatusHistory.findFirst({
    where: { propertyId, action: 'paused', toStatus: PropertyStatus.suspended }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  });
  const recorded = await tx.propertyStatusHistory.findFirst({
    where: { propertyId, action: 'edited', createdAt: { gte: suspension?.createdAt }, changes: { array_contains: [{ field: 'media' }] } }, select: { id: true },
  });
  if (!recorded) await recordSuspendedEdit(tx, propertyId, actorId, [{ field: 'media' }]);
}
