-- Servicios, pedidos y avisos de pago. No destructiva: tipos, tablas y una columna nuevas.
-- CreateEnum
CREATE TYPE "ServiceKind" AS ENUM ('featured_listing', 'listing_renewal', 'extra_listing');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('pending', 'paid', 'failed', 'cancelled', 'refunded');

-- AlterTable
ALTER TABLE "Property" ADD COLUMN     "featuredUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Service" (
    "id" TEXT NOT NULL,
    "kind" "ServiceKind" NOT NULL,
    "priceCHF" INTEGER,
    "durationDays" INTEGER,
    "advertiserKinds" "AdvertiserKind"[],
    "planIds" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "content" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Service_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "userId" TEXT,
    "serviceId" TEXT NOT NULL,
    "kind" "ServiceKind" NOT NULL,
    "serviceContent" JSONB NOT NULL,
    "amountCHF" INTEGER NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "propertyId" TEXT,
    "propertyTitle" TEXT,
    "status" "OrderStatus" NOT NULL DEFAULT 'pending',
    "openKey" TEXT,
    "provider" TEXT NOT NULL,
    "providerReference" TEXT,
    "checkoutUrl" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "effectStartsAt" TIMESTAMP(3),
    "effectEndsAt" TIMESTAMP(3),
    "issue" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amountRappen" INTEGER,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Order_number_key" ON "Order"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Order_openKey_key" ON "Order"("openKey");

-- CreateIndex
CREATE INDEX "Order_userId_createdAt_idx" ON "Order"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Order_userId_kind_effectEndsAt_idx" ON "Order"("userId", "kind", "effectEndsAt");

-- CreateIndex
CREATE INDEX "Order_propertyId_idx" ON "Order"("propertyId");

-- CreateIndex
CREATE INDEX "Order_serviceId_idx" ON "Order"("serviceId");

-- CreateIndex
CREATE INDEX "Order_status_createdAt_idx" ON "Order"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Order_status_expiresAt_idx" ON "Order"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Order_provider_providerReference_key" ON "Order"("provider", "providerReference");

-- CreateIndex
CREATE INDEX "PaymentEvent_orderId_receivedAt_idx" ON "PaymentEvent"("orderId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentEvent_provider_eventId_key" ON "PaymentEvent"("provider", "eventId");

-- CreateIndex
CREATE INDEX "Property_featuredUntil_idx" ON "Property"("featuredUntil");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentEvent" ADD CONSTRAINT "PaymentEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Servicios iniciales, inactivos y sin precio ni duración: los define administración.
INSERT INTO "Service" ("id", "kind", "active", "advertiserKinds", "planIds", "sortOrder", "content", "updatedAt") VALUES
('featured', 'featured_listing', false, '{}', '{}', 1, '{
  "es": {"name": "Anuncio destacado", "description": "Muestre su anuncio entre los primeros resultados del catálogo."},
  "en": {"name": "Featured listing", "description": "Show your listing among the first results in the catalogue."},
  "de-CH": {"name": "Hervorgehobenes Inserat", "description": "Zeigen Sie Ihr Inserat unter den ersten Ergebnissen im Katalog."},
  "fr": {"name": "Annonce mise en avant", "description": "Affichez votre annonce parmi les premiers résultats du catalogue."}
}', CURRENT_TIMESTAMP),
('renewal', 'listing_renewal', false, '{}', '{}', 2, '{
  "es": {"name": "Ampliar la publicación", "description": "Añada días a la fecha de vencimiento de su anuncio."},
  "en": {"name": "Extend your listing", "description": "Add days to the expiry date of your listing."},
  "de-CH": {"name": "Inserat verlängern", "description": "Verlängern Sie die Laufzeit Ihres Inserats um weitere Tage."},
  "fr": {"name": "Prolonger l’annonce", "description": "Ajoutez des jours à la date d’expiration de votre annonce."}
}', CURRENT_TIMESTAMP),
('extra-listing', 'extra_listing', false, '{}', '{}', 3, '{
  "es": {"name": "Anuncio adicional", "description": "Publique un anuncio más sin cambiar de plan."},
  "en": {"name": "Additional listing", "description": "Publish one more listing without changing your plan."},
  "de-CH": {"name": "Zusätzliches Inserat", "description": "Veröffentlichen Sie ein weiteres Inserat, ohne den Plan zu wechseln."},
  "fr": {"name": "Annonce supplémentaire", "description": "Publiez une annonce de plus sans changer de formule."}
}', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
