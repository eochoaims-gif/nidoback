-- Reenvío de anuncios rechazados: null = no viene de un rechazo; false = rechazado y sin cambios; true = ya cambió algo.
ALTER TABLE "Property" ADD COLUMN "editedSinceRejection" BOOLEAN;

UPDATE "Property" SET "editedSinceRejection" = false WHERE "status" = 'rejected';
