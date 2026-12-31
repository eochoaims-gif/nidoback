import { whatsappNumber } from '../../../common/utils/phone';
import { Operation, type Prisma, type Property } from '../../../generated/prisma/client';
import { LIVE_STATUSES } from './live-edit.policy';
import { recordPropertyHistory } from './property-history';

/**
 * Cambios de un anuncio ya aprobado que administración debe comprobar: son la vía habitual para convertir
 * un anuncio legítimo en una estafa. El anuncio sigue visible; solo entra en una cola.
 */
export const SENSITIVE_REASONS = ['contact', 'price_drop'] as const;
export type SensitiveReason = (typeof SENSITIVE_REASONS)[number];

/** Bajada, respecto al último precio aprobado o comprobado, a partir de la cual hay que mirarlo. */
export const PRICE_DROP_PERCENT = 20;

export interface PendingCheck {
  since: string;
  reasons: SensitiveReason[];
}

/** Condición de la cola: fuera de «publicado» y «pausado» no hay nada visible que comprobar. */
export const pendingCheckWhere = { status: { in: [...LIVE_STATUSES] }, pendingCheckSince: { not: null } } satisfies Prisma.PropertyWhereInput;

/** Nada pendiente. Con `prices`, además pasan a ser los precios de referencia. */
export function closeCheck(prices?: Pick<Property, 'salePrice' | 'rentPrice'>) {
  return {
    pendingCheckSince: null,
    pendingCheckReasons: [],
    ...(prices ? { approvedSalePrice: prices.salePrice, approvedRentPrice: prices.rentPrice } : {}),
  } satisfies Prisma.PropertyUpdateManyMutationInput;
}

export function toPendingCheck(property: Pick<Property, 'status' | 'pendingCheckSince' | 'pendingCheckReasons'>): PendingCheck | null {
  if (!property.pendingCheckSince || !LIVE_STATUSES.includes(property.status)) return null;
  return { since: property.pendingCheckSince.toISOString(), reasons: property.pendingCheckReasons as SensitiveReason[] };
}

interface ContactData {
  useRegistrationContact: boolean;
  contactEmail: string;
  contactPhone: string;
  whatsappPhone: string;
}

/**
 * Con «usar datos de la cuenta», el teléfono de contacto es el de la cuenta (si lo tiene); si no, el propio
 * del anuncio. Nunca se modifica el teléfono de la cuenta desde el anuncio.
 */
export function publicPhone(contact: Pick<ContactData, 'useRegistrationContact' | 'contactPhone'>, accountPhone: string | null | undefined): string | null {
  if (contact.useRegistrationContact && accountPhone) return accountPhone;
  return contact.contactPhone || null;
}

/** Compara lo que ve el público: reenviar el formulario puede cambiar lo guardado sin cambiar el contacto. */
export function publicContactChanged(before: ContactData, after: ContactData, accountPhone: string | null | undefined): boolean {
  return before.contactEmail !== after.contactEmail
    || whatsappNumber(before.whatsappPhone) !== whatsappNumber(after.whatsappPhone)
    || publicPhone(before, accountPhone) !== publicPhone(after, accountPhone);
}

export function isPriceDrop(reference: number | null, price: number | null): boolean {
  return reference !== null && price !== null && price * 100 <= reference * (100 - PRICE_DROP_PERCENT);
}

type Priced = Pick<Property, 'operation' | 'salePrice' | 'rentPrice' | 'approvedSalePrice' | 'approvedRentPrice'>;

/** Precios que se muestran según la operación. Un precio sin referencia toma el valor actual. */
export function comparePrices(property: Priced): { dropped: boolean; references: Partial<Pick<Property, 'approvedSalePrice' | 'approvedRentPrice'>> } {
  const sale = property.operation !== Operation.arriendo;
  const rent = property.operation !== Operation.venta;
  return {
    dropped: (sale && isPriceDrop(property.approvedSalePrice, property.salePrice)) || (rent && isPriceDrop(property.approvedRentPrice, property.rentPrice)),
    references: {
      ...(sale && property.approvedSalePrice === null && property.salePrice !== null ? { approvedSalePrice: property.salePrice } : {}),
      ...(rent && property.approvedRentPrice === null && property.rentPrice !== null ? { approvedRentPrice: property.rentPrice } : {}),
    },
  };
}

/**
 * Tras guardar una edición de un anuncio publicado o pausado. Llamar en la misma transacción y DESPUÉS de
 * actualizar la fila: así está bloqueada y dos ediciones a la vez no se pisan los motivos.
 * Devuelve `true` si acaba de entrar en la cola (hay que avisar).
 */
export async function markSensitiveEdit(tx: Prisma.TransactionClient, propertyId: string, changed: { contact: boolean; price: boolean }): Promise<boolean> {
  if (!changed.contact && !changed.price) return false;
  const property = await tx.property.findUniqueOrThrow({
    where: { id: propertyId },
    select: {
      operation: true, salePrice: true, rentPrice: true, approvedSalePrice: true, approvedRentPrice: true, pendingCheckSince: true, pendingCheckReasons: true,
    },
  });
  const { dropped, references } = changed.price ? comparePrices(property) : { dropped: false, references: {} };
  const found: SensitiveReason[] = [...(changed.contact ? ['contact' as const] : []), ...(dropped ? ['price_drop' as const] : [])];
  const reasons = SENSITIVE_REASONS.filter((reason) => found.includes(reason) || property.pendingCheckReasons.includes(reason));
  const isNew = found.length > 0 && property.pendingCheckSince === null;
  if (found.length || Object.keys(references).length) {
    await tx.property.update({
      where: { id: propertyId },
      data: { ...references, ...(found.length ? { pendingCheckReasons: reasons, pendingCheckSince: property.pendingCheckSince ?? new Date() } : {}) },
    });
  }
  return isNew;
}

/**
 * La cuenta cambió de teléfono: afecta a los anuncios visibles que lo publican. Consultas por lotes, porque una
 * agencia puede tener cientos. Devuelve los que acaban de entrar en la cola.
 */
export async function markAccountPhoneChange(
  tx: Prisma.TransactionClient,
  ownerId: string,
  before: string | null,
  after: string | null,
): Promise<{ id: string; title: string }[]> {
  if (before === after) return [];
  const linked = await tx.property.findMany({
    where: { ownerId, status: { in: [...LIVE_STATUSES] }, contact: { useRegistrationContact: true } },
    select: { id: true, contact: { select: { useRegistrationContact: true, contactPhone: true } } },
  });
  const ids = linked.filter(({ contact }) => contact && publicPhone(contact, before) !== publicPhone(contact, after)).map(({ id }) => id);
  if (!ids.length) return [];
  const now = new Date();
  // Bloquea las filas antes de leer qué estaba ya pendiente.
  const rows = await tx.property.updateManyAndReturn({
    where: { id: { in: ids }, status: { in: [...LIVE_STATUSES] } },
    data: { updatedAt: now },
    select: { id: true, title: true, status: true, pendingCheckSince: true, pendingCheckReasons: true },
  });
  const added = rows.filter((row) => row.pendingCheckSince === null);
  const extended = rows.filter((row) => row.pendingCheckSince !== null && !row.pendingCheckReasons.includes('contact'));
  if (added.length) {
    await tx.property.updateMany({ where: { id: { in: added.map(({ id }) => id) } }, data: { pendingCheckSince: now, pendingCheckReasons: ['contact'] } });
  }
  if (extended.length) {
    // El otro único motivo posible es `price_drop`: así se conserva el orden.
    await tx.property.updateMany({ where: { id: { in: extended.map(({ id }) => id) } }, data: { pendingCheckReasons: [...SENSITIVE_REASONS] } });
  }
  await recordPropertyHistory(
    tx,
    ...rows.map(({ id, status }) => ({ propertyId: id, actorId: ownerId, action: 'edited' as const, fromStatus: status, toStatus: status, changes: [{ field: 'contact' as const }] })),
  );
  return added.map(({ id, title }) => ({ id, title }));
}
