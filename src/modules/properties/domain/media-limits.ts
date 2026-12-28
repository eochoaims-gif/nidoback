import type { MediaKind } from '../../../generated/prisma/client';

/** Archivos por anuncio. El máximo de vídeos lo puede cambiar cada plan. */
const DEFAULT_LIMITS: Record<MediaKind, number> = { image: 30, video: 3, document: 10 };

/** Tope de lo que el administrador puede fijar en un plan (es también el máximo que se puede reordenar). */
export const MAX_VIDEOS_PER_LISTING = 50;

export interface VideoLimitPlan {
  videosPerListing: number | null;
}

/** `null` o sin plan: el máximo general. `0`: el plan no incluye vídeos. */
export function mediaLimit(kind: MediaKind, plan: VideoLimitPlan | null | undefined): number {
  return kind === 'video' ? (plan?.videosPerListing ?? DEFAULT_LIMITS.video) : DEFAULT_LIMITS[kind];
}
