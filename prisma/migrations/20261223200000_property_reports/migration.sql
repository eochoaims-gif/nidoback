-- Denuncias de anuncios. No destructiva: tipos, tablas y valores nuevos.
-- CreateEnum
CREATE TYPE "ReportReason" AS ENUM ('fraud', 'incorrect_information', 'not_available', 'duplicate', 'inappropriate', 'other');

-- CreateEnum
CREATE TYPE "ReportCaseStatus" AS ENUM ('open', 'upheld', 'dismissed');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'property_reported';
ALTER TYPE "NotificationType" ADD VALUE 'report_upheld';
ALTER TYPE "NotificationType" ADD VALUE 'report_dismissed';

-- CreateTable
CREATE TABLE "PropertyReportCase" (
    "id" TEXT NOT NULL,
    "propertyId" TEXT,
    "ownerId" TEXT,
    "propertyTitle" TEXT NOT NULL,
    "status" "ReportCaseStatus" NOT NULL DEFAULT 'open',
    "openKey" TEXT,
    "reportCount" INTEGER NOT NULL DEFAULT 0,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReportAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolutionNote" TEXT,

    CONSTRAINT "PropertyReportCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PropertyReport" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "reporterId" TEXT,
    "reason" "ReportReason" NOT NULL,
    "details" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PropertyReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PropertyReportCase_openKey_key" ON "PropertyReportCase"("openKey");

-- CreateIndex
CREATE INDEX "PropertyReportCase_status_lastReportAt_idx" ON "PropertyReportCase"("status", "lastReportAt");

-- CreateIndex
CREATE INDEX "PropertyReportCase_propertyId_idx" ON "PropertyReportCase"("propertyId");

-- CreateIndex
CREATE INDEX "PropertyReportCase_ownerId_idx" ON "PropertyReportCase"("ownerId");

-- CreateIndex
CREATE INDEX "PropertyReportCase_resolvedById_idx" ON "PropertyReportCase"("resolvedById");

-- CreateIndex
CREATE INDEX "PropertyReport_reporterId_idx" ON "PropertyReport"("reporterId");

-- CreateIndex
CREATE UNIQUE INDEX "PropertyReport_caseId_reporterId_key" ON "PropertyReport"("caseId", "reporterId");

-- AddForeignKey
ALTER TABLE "PropertyReportCase" ADD CONSTRAINT "PropertyReportCase_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PropertyReportCase" ADD CONSTRAINT "PropertyReportCase_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PropertyReportCase" ADD CONSTRAINT "PropertyReportCase_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PropertyReport" ADD CONSTRAINT "PropertyReport_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "PropertyReportCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PropertyReport" ADD CONSTRAINT "PropertyReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

