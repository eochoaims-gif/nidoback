-- Notificaciones en tiempo real: outbox de eventos, idempotencia, avisos resueltos,
-- última visita y suscripciones Web Push. Solo añade columnas y tablas (no destructiva).

ALTER TABLE "User" ADD COLUMN "notificationsSeenAt" TIMESTAMP(3);

ALTER TABLE "Notification" ADD COLUMN "eventId" TEXT;
ALTER TABLE "Notification" ADD COLUMN "resolvedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Notification_eventId_userId_key" ON "Notification"("eventId", "userId");
CREATE INDEX "Notification_type_propertyId_resolvedAt_idx" ON "Notification"("type", "propertyId", "resolvedAt");

-- Los avisos de envío a revisión de anuncios que ya no están en revisión quedan resueltos.
UPDATE "Notification" AS n
SET "resolvedAt" = CURRENT_TIMESTAMP, "readAt" = COALESCE(n."readAt", CURRENT_TIMESTAMP)
FROM "Property" AS p
WHERE n."type" = 'property_submitted' AND n."propertyId" = p."id" AND p."status" <> 'in_review';

CREATE TABLE "OutboxEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "dedupeKey" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "processedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OutboxEvent_dedupeKey_key" ON "OutboxEvent"("dedupeKey");
CREATE INDEX "OutboxEvent_processedAt_failedAt_availableAt_idx" ON "OutboxEvent"("processedAt", "failedAt", "availableAt");

CREATE TABLE "PushSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
