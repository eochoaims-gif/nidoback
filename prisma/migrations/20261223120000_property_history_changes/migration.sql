-- Detalle de los campos cambiados en un anuncio publicado (acción `edited`). No destructiva.
ALTER TABLE "PropertyStatusHistory" ADD COLUMN "changes" JSONB;
