-- Título y descripción opcionales de los vídeos. No destructiva.
ALTER TABLE "PropertyMedia"
  ADD COLUMN "title" TEXT,
  ADD COLUMN "description" TEXT;
