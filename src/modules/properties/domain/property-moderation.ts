import { PropertyStatus, type Prisma } from '../../../generated/prisma/client';

export interface ModerationEntry {
  propertyId: string;
  /** Estado en el que queda el anuncio. */
  status: PropertyStatus;
  /** La ve el anunciante. Los motivos internos van solo en `PropertyStatusHistory`. null = sin observación vigente. */
  note: string | null;
  /** null = lo envió el propio anunciante. */
  reviewerId: string | null;
}

/** Registra el paso por moderación. Llamar siempre con la transacción que cambia el estado. */
export async function recordModeration(tx: Prisma.TransactionClient, ...entries: ModerationEntry[]): Promise<void> {
  if (entries.length) await tx.propertyModerationLog.createMany({ data: entries });
}

/** La observación vigente es la de la última entrada. */
export const latestModeration = {
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  take: 1,
  select: { note: true },
} satisfies Prisma.Property$moderationLogsArgs;

export interface PreviousRejection {
  at: string;
  /** Motivo que vio el anunciante. */
  reason: string | null;
}

/** De los anuncios dados, los que administración rechazó en su último dictamen. Los envíos no son un dictamen. */
export async function previousRejections(db: Pick<Prisma.TransactionClient, 'propertyModerationLog'>, propertyIds: string[]): Promise<Map<string, PreviousRejection>> {
  if (!propertyIds.length) return new Map();
  const verdicts = await db.propertyModerationLog.findMany({
    where: { propertyId: { in: propertyIds }, status: { not: PropertyStatus.in_review } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    distinct: ['propertyId'],
    select: { propertyId: true, status: true, note: true, createdAt: true },
  });
  return new Map(
    verdicts
      .filter(({ status }) => status === PropertyStatus.rejected)
      .map(({ propertyId, note, createdAt }) => [propertyId, { at: createdAt.toISOString(), reason: note }]),
  );
}

export const currentNote = (logs: readonly { note: string | null }[]): string | null => logs[0]?.note ?? null;
