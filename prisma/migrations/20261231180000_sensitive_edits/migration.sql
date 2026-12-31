-- Control de lo que cambia después de aprobar un anuncio.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'property_sensitive_edit';

ALTER TABLE "Property"
  ADD COLUMN "approvedSalePrice" INTEGER,
  ADD COLUMN "approvedRentPrice" INTEGER,
  ADD COLUMN "pendingCheckSince" TIMESTAMPTZ(3),
  ADD COLUMN "pendingCheckReasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "editedSinceSuspension" BOOLEAN NOT NULL DEFAULT false;

-- Los anuncios que ya pasaron por revisión parten de su precio actual: ninguno queda marcado.
UPDATE "Property" SET "approvedSalePrice" = "salePrice", "approvedRentPrice" = "rentPrice"
WHERE "status" IN ('published', 'paused', 'suspended');

CREATE INDEX "Property_pendingCheckSince_idx" ON "Property"("pendingCheckSince");
