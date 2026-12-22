import { PropertyStatus, type Prisma } from '../../../generated/prisma/client';

export interface OwnerPropertyCounts {
  /** Anuncios en cualquier estado. */
  propertiesCount: number;
  /** Anuncios publicados. */
  activePropertiesCount: number;
}

/** Recuento de anuncios por anunciante, agregado en la base: una consulta por página de resultados. */
export async function countPropertiesByOwner(
  db: Pick<Prisma.TransactionClient, 'property'>,
  ownerIds: string[],
): Promise<(ownerId: string) => OwnerPropertyCounts> {
  const counts = new Map<string, OwnerPropertyCounts>();
  const groups = ownerIds.length
    ? await db.property.groupBy({ by: ['ownerId', 'status'], where: { ownerId: { in: ownerIds } }, _count: { _all: true } })
    : [];
  for (const { ownerId, status, _count } of groups) {
    const current = counts.get(ownerId) ?? { propertiesCount: 0, activePropertiesCount: 0 };
    current.propertiesCount += _count._all;
    if (status === PropertyStatus.published) current.activePropertiesCount = _count._all;
    counts.set(ownerId, current);
  }
  return (ownerId) => counts.get(ownerId) ?? { propertiesCount: 0, activePropertiesCount: 0 };
}
