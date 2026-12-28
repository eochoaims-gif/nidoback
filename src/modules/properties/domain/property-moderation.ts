import type { Prisma, PropertyStatus } from '../../../generated/prisma/client';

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

export const currentNote = (logs: readonly { note: string | null }[]): string | null => logs[0]?.note ?? null;
