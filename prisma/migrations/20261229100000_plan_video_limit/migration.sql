-- Máximo de vídeos por anuncio de cada plan. null = el general de la plataforma (como hasta ahora). No destructiva.
ALTER TABLE "Plan" ADD COLUMN "videosPerListing" INTEGER;
