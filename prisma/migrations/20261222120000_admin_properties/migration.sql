-- Administración de propiedades: historial de estados, índices del listado y avisos de pausa/reactivación.
-- No destructiva: solo añade una tabla, índices y valores de enum. Sin backfill del historial.

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'property_paused';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'property_reactivated';

CREATE TABLE "PropertyStatusHistory" (
    "id" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "fromStatus" "PropertyStatus",
    "toStatus" "PropertyStatus" NOT NULL,
    "note" TEXT,
    "bulkId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PropertyStatusHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PropertyStatusHistory_propertyId_createdAt_idx" ON "PropertyStatusHistory"("propertyId", "createdAt");
CREATE INDEX "PropertyStatusHistory_actorId_idx" ON "PropertyStatusHistory"("actorId");
CREATE INDEX "PropertyStatusHistory_bulkId_idx" ON "PropertyStatusHistory"("bulkId");
ALTER TABLE "PropertyStatusHistory" ADD CONSTRAINT "PropertyStatusHistory_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PropertyStatusHistory" ADD CONSTRAINT "PropertyStatusHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Property_status_updatedAt_idx" ON "Property"("status", "updatedAt");
CREATE INDEX "Property_status_createdAt_idx" ON "Property"("status", "createdAt");
CREATE INDEX "Property_expiresAt_idx" ON "Property"("expiresAt");
CREATE INDEX "Property_postalCode_idx" ON "Property"("postalCode");
