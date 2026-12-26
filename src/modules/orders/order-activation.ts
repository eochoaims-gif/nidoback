import { type Order, type Prisma, PropertyStatus, ServiceKind } from '../../generated/prisma/client';
import { recordPropertyHistory } from '../properties/domain/property-history';
import type { OrderIssue } from './orders.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

export type ActivationResult = { effectStartsAt: Date; effectEndsAt: Date; issue: null } | { issue: OrderIssue };

/**
 * Aplica lo comprado, dentro de la transacción que marca el pedido como cobrado. Si ya no se puede (el anuncio se borró
 * o se vendió mientras pagaba), no lanza un error: el cobro existe y queda con `issue` para administración.
 */
export async function activateOrder(tx: Prisma.TransactionClient, order: Order, now: Date): Promise<ActivationResult> {
  if (!order.userId) return { issue: 'buyer_deleted' };
  const period = (from: Date) => ({ effectStartsAt: from, effectEndsAt: new Date(from.getTime() + order.durationDays * DAY_MS), issue: null });
  // La plaza adicional no toca nada más: el cupo se calcula con los pedidos vigentes.
  if (order.kind === ServiceKind.extra_listing) return period(now);

  if (!order.propertyId) return { issue: 'property_deleted' };
  // Bloqueo: dos cobros a la vez para el mismo anuncio deben sumar sus días.
  await tx.$queryRaw`SELECT 1 FROM "Property" WHERE "id" = ${order.propertyId} FOR UPDATE`;
  const property = await tx.property.findUnique({
    where: { id: order.propertyId },
    select: { id: true, status: true, expiresAt: true, featured: true, featuredUntil: true },
  });
  if (!property) return { issue: 'property_deleted' };
  if (property.status !== PropertyStatus.published && property.status !== PropertyStatus.paused) return { issue: 'property_not_published' };

  const history = { propertyId: property.id, actorId: null, fromStatus: property.status, toStatus: property.status };
  const later = (date: Date | null) => (date && date > now ? date : now);

  if (order.kind === ServiceKind.listing_renewal) {
    if (!property.expiresAt) return { issue: 'property_without_expiry' };
    const effect = period(later(property.expiresAt));
    await tx.property.update({ where: { id: property.id }, data: { expiresAt: effect.effectEndsAt } });
    await recordPropertyHistory(tx, { ...history, action: 'renewed' });
    return effect;
  }

  if (property.featured && !property.featuredUntil) return { issue: 'already_featured' };
  const effect = period(later(property.featuredUntil));
  await tx.property.update({ where: { id: property.id }, data: { featured: true, featuredUntil: effect.effectEndsAt } });
  if (!property.featured) await recordPropertyHistory(tx, { ...history, action: 'featured' });
  return effect;
}
