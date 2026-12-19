-- Teléfono opcional del usuario y aviso a los administradores cuando un anuncio pasa a revisión.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'property_submitted';
ALTER TABLE "User" ADD COLUMN "phone" TEXT;
