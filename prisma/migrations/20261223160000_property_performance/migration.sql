-- Rendimiento de los anuncios. No destructiva: solo tablas nuevas.
CREATE TABLE "PropertyDailyStat" (
    "propertyId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "contacts" INTEGER NOT NULL DEFAULT 0,
    "whatsapp" INTEGER NOT NULL DEFAULT 0,
    "phone" INTEGER NOT NULL DEFAULT 0,
    "email" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PropertyDailyStat_pkey" PRIMARY KEY ("propertyId","day")
);

CREATE TABLE "PropertyStatVisit" (
    "key" TEXT NOT NULL,
    "day" DATE NOT NULL,

    CONSTRAINT "PropertyStatVisit_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "PropertyStatSalt" (
    "day" DATE NOT NULL,
    "salt" TEXT NOT NULL,

    CONSTRAINT "PropertyStatSalt_pkey" PRIMARY KEY ("day")
);

CREATE INDEX "PropertyDailyStat_day_idx" ON "PropertyDailyStat"("day");
CREATE INDEX "PropertyStatVisit_day_idx" ON "PropertyStatVisit"("day");

ALTER TABLE "PropertyDailyStat" ADD CONSTRAINT "PropertyDailyStat_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;
