-- Reparto de "Property" en datos de búsqueda, "PropertyDetail", "PropertyContact" y "PropertyModerationLog".
-- Copia, comprueba y solo entonces borra las columnas antiguas. PostgreSQL ejecuta el archivo en una única
-- transacción: si la comprobación falla, la base queda como estaba.
-- La versión anterior de la API no funciona con este esquema: deténgala antes de aplicarlo.

-- 1. Fechas con zona horaria. Lo guardado ya estaba en UTC: `USING` lo indica sin depender de la zona de la conexión.
ALTER TABLE "User"
  ALTER COLUMN "blockedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "blockedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "lockedUntil" SET DATA TYPE TIMESTAMPTZ(3) USING "lockedUntil" AT TIME ZONE 'UTC',
  ALTER COLUMN "notificationsSeenAt" SET DATA TYPE TIMESTAMPTZ(3) USING "notificationsSeenAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "emailVerifiedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "emailVerifiedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "TermsAcceptance"
  ALTER COLUMN "acceptedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "acceptedAt" AT TIME ZONE 'UTC';
ALTER TABLE "PasswordResetToken"
  ALTER COLUMN "expiresAt" SET DATA TYPE TIMESTAMPTZ(3) USING "expiresAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "usedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "usedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "RefreshToken"
  ALTER COLUMN "expiresAt" SET DATA TYPE TIMESTAMPTZ(3) USING "expiresAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "revokedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "revokedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "StoredFile"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "AdvertiserProfile"
  ALTER COLUMN "submittedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "submittedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "planSelectedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "planSelectedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "VerificationDocument"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "VerificationHistoryItem"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Plan"
  ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Property"
  ALTER COLUMN "featuredUntil" SET DATA TYPE TIMESTAMPTZ(3) USING "featuredUntil" AT TIME ZONE 'UTC',
  ALTER COLUMN "publishedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "publishedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "expiresAt" SET DATA TYPE TIMESTAMPTZ(3) USING "expiresAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "PropertyStatusHistory"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "PropertyMedia"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Favorite"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "VirtualTour"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Notification"
  ALTER COLUMN "readAt" SET DATA TYPE TIMESTAMPTZ(3) USING "readAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "archivedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "archivedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "deletedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "deletedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "resolvedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "resolvedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "OutboxEvent"
  ALTER COLUMN "occurredAt" SET DATA TYPE TIMESTAMPTZ(3) USING "occurredAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "availableAt" SET DATA TYPE TIMESTAMPTZ(3) USING "availableAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "lockedUntil" SET DATA TYPE TIMESTAMPTZ(3) USING "lockedUntil" AT TIME ZONE 'UTC',
  ALTER COLUMN "processedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "processedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "failedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "failedAt" AT TIME ZONE 'UTC';
ALTER TABLE "EmailJob"
  ALTER COLUMN "availableAt" SET DATA TYPE TIMESTAMPTZ(3) USING "availableAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "lockedUntil" SET DATA TYPE TIMESTAMPTZ(3) USING "lockedUntil" AT TIME ZONE 'UTC',
  ALTER COLUMN "expiresAt" SET DATA TYPE TIMESTAMPTZ(3) USING "expiresAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "sentAt" SET DATA TYPE TIMESTAMPTZ(3) USING "sentAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "PropertyReportCase"
  ALTER COLUMN "openedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "openedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "lastReportAt" SET DATA TYPE TIMESTAMPTZ(3) USING "lastReportAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "resolvedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "resolvedAt" AT TIME ZONE 'UTC';
ALTER TABLE "PropertyReport"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "PushSubscription"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "lastUsedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "lastUsedAt" AT TIME ZONE 'UTC';
ALTER TABLE "SecurityAuditLog"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Service"
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Order"
  ALTER COLUMN "expiresAt" SET DATA TYPE TIMESTAMPTZ(3) USING "expiresAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "paidAt" SET DATA TYPE TIMESTAMPTZ(3) USING "paidAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "refundedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "refundedAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "effectStartsAt" SET DATA TYPE TIMESTAMPTZ(3) USING "effectStartsAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "effectEndsAt" SET DATA TYPE TIMESTAMPTZ(3) USING "effectEndsAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "PaymentEvent"
  ALTER COLUMN "receivedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "receivedAt" AT TIME ZONE 'UTC';

-- 2. Tablas nuevas. Seguridad por filas, como en todas: la API pública de Supabase no puede leerlas.
CREATE TABLE "PropertyDetail" (
    "propertyId" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "surroundings" TEXT NOT NULL DEFAULT '',
    "characteristics" TEXT[],
    "highlights" TEXT[],
    "heating" TEXT NOT NULL DEFAULT '',
    "energyRating" TEXT NOT NULL DEFAULT '',
    "halfBathrooms" INTEGER,
    "livingRooms" INTEGER,
    "kitchens" INTEGER,
    "yearBuilt" INTEGER,
    "floor" INTEGER,

    CONSTRAINT "PropertyDetail_pkey" PRIMARY KEY ("propertyId")
);

CREATE TABLE "PropertyContact" (
    "propertyId" TEXT NOT NULL,
    "contactName" TEXT NOT NULL DEFAULT '',
    "contactEmail" TEXT NOT NULL DEFAULT '',
    "contactPhone" TEXT NOT NULL DEFAULT '',
    "whatsappPhone" TEXT NOT NULL DEFAULT '',
    "useRegistrationContact" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PropertyContact_pkey" PRIMARY KEY ("propertyId")
);

CREATE TABLE "PropertyModerationLog" (
    "id" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "status" "PropertyStatus" NOT NULL,
    "note" TEXT,
    "reviewerId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PropertyModerationLog_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "PropertyDetail" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PropertyContact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PropertyModerationLog" ENABLE ROW LEVEL SECURITY;

-- 3. Copia de los datos.
INSERT INTO "PropertyDetail" ("propertyId", "description", "surroundings", "characteristics", "highlights", "heating", "energyRating", "halfBathrooms", "livingRooms", "kitchens", "yearBuilt", "floor")
SELECT "id", "description", "surroundings", "characteristics", "highlights", "heating", "energyRating", "halfBathrooms", "livingRooms", "kitchens", "yearBuilt", "floor" FROM "Property";

INSERT INTO "PropertyContact" ("propertyId", "contactName", "contactEmail", "contactPhone", "whatsappPhone", "useRegistrationContact")
SELECT "id", "contactName", "contactEmail", "contactPhone", "whatsappPhone", "useRegistrationContact" FROM "Property";

-- Revisiones anteriores, desde la auditoría. La nota de una suspensión puede ser interna (motivo de bloqueo de la
-- cuenta), así que no se copia aquí; sigue en "PropertyStatusHistory".
INSERT INTO "PropertyModerationLog" ("id", "propertyId", "status", "note", "reviewerId", "createdAt")
SELECT h."id", h."propertyId", h."toStatus",
  CASE WHEN h."action" IN ('rejected', 'changes_requested') THEN h."note" END,
  CASE WHEN h."action" <> 'submitted' THEN h."actorId" END,
  h."createdAt"
FROM "PropertyStatusHistory" h
WHERE h."action" IN ('submitted', 'approved', 'rejected', 'changes_requested')
  OR (h."action" = 'paused' AND h."toStatus" = 'suspended')
  OR (h."action" = 'reactivated' AND h."fromStatus" = 'suspended');

-- La observación vigente de cada anuncio es la de su última entrada: se añade una donde no coincida.
INSERT INTO "PropertyModerationLog" ("id", "propertyId", "status", "note", "reviewerId", "createdAt")
SELECT gen_random_uuid()::text, p."id", p."status", p."moderationNote", last."reviewerId",
  GREATEST(p."updatedAt", last."createdAt" + INTERVAL '1 millisecond')
FROM "Property" p
LEFT JOIN LATERAL (
  SELECT l."note", l."reviewerId", l."createdAt" FROM "PropertyModerationLog" l
  WHERE l."propertyId" = p."id" ORDER BY l."createdAt" DESC, l."id" DESC LIMIT 1
) last ON TRUE
WHERE p."moderationNote" IS DISTINCT FROM last."note";

-- 4. Comprobación: ni un dato perdido o distinto antes de borrar nada.
DO $$
DECLARE different integer;
BEGIN
  SELECT count(*) INTO different
  FROM "Property" p
  LEFT JOIN "PropertyDetail" d ON d."propertyId" = p."id"
  LEFT JOIN "PropertyContact" c ON c."propertyId" = p."id"
  LEFT JOIN LATERAL (
    SELECT l."note" FROM "PropertyModerationLog" l WHERE l."propertyId" = p."id" ORDER BY l."createdAt" DESC, l."id" DESC LIMIT 1
  ) m ON TRUE
  WHERE d."propertyId" IS NULL OR c."propertyId" IS NULL
    OR (p."description", p."surroundings", p."characteristics", p."highlights", p."heating", p."energyRating", p."halfBathrooms", p."livingRooms", p."kitchens", p."yearBuilt", p."floor")
      IS DISTINCT FROM (d."description", d."surroundings", d."characteristics", d."highlights", d."heating", d."energyRating", d."halfBathrooms", d."livingRooms", d."kitchens", d."yearBuilt", d."floor")
    OR (p."contactName", p."contactEmail", p."contactPhone", p."whatsappPhone", p."useRegistrationContact")
      IS DISTINCT FROM (c."contactName", c."contactEmail", c."contactPhone", c."whatsappPhone", c."useRegistrationContact")
    OR p."moderationNote" IS DISTINCT FROM m."note";
  IF different > 0 THEN
    RAISE EXCEPTION 'Migración cancelada: % anuncios no coinciden tras la copia', different;
  END IF;
END $$;

-- 5. Columnas ya copiadas. Habitaciones, baños y plazas conservan su valor y pasan a ser opcionales.
ALTER TABLE "Property"
  DROP COLUMN "description",
  DROP COLUMN "surroundings",
  DROP COLUMN "characteristics",
  DROP COLUMN "highlights",
  DROP COLUMN "heating",
  DROP COLUMN "energyRating",
  DROP COLUMN "halfBathrooms",
  DROP COLUMN "livingRooms",
  DROP COLUMN "kitchens",
  DROP COLUMN "yearBuilt",
  DROP COLUMN "floor",
  DROP COLUMN "contactName",
  DROP COLUMN "contactEmail",
  DROP COLUMN "contactPhone",
  DROP COLUMN "whatsappPhone",
  DROP COLUMN "useRegistrationContact",
  DROP COLUMN "moderationNote",
  ALTER COLUMN "bedrooms" DROP NOT NULL,
  ALTER COLUMN "bedrooms" DROP DEFAULT,
  ALTER COLUMN "bathrooms" DROP NOT NULL,
  ALTER COLUMN "bathrooms" DROP DEFAULT,
  ALTER COLUMN "parking" DROP NOT NULL,
  ALTER COLUMN "parking" DROP DEFAULT;

-- 6. Índices. El de estado y operación queda cubierto por el nuevo; los de ciudad y código postal no servían para
--    las búsquedas parciales (`ILIKE`, prefijo) con las que se consultan.
DROP INDEX "Property_status_operation_idx";
DROP INDEX "Property_postalCode_idx";
DROP INDEX "Property_city_idx";
CREATE INDEX "PropertyModerationLog_propertyId_createdAt_idx" ON "PropertyModerationLog"("propertyId", "createdAt");
CREATE INDEX "PropertyModerationLog_reviewerId_idx" ON "PropertyModerationLog"("reviewerId");
CREATE INDEX "Property_status_operation_city_idx" ON "Property"("status", "operation", "city");
CREATE INDEX "Property_status_propertyType_idx" ON "Property"("status", "propertyType");

ALTER TABLE "PropertyDetail" ADD CONSTRAINT "PropertyDetail_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PropertyContact" ADD CONSTRAINT "PropertyContact_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PropertyModerationLog" ADD CONSTRAINT "PropertyModerationLog_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PropertyModerationLog" ADD CONSTRAINT "PropertyModerationLog_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
