-- Cola de correos, verificación de la dirección y preferencias. No destructiva.
-- CreateEnum
CREATE TYPE "EmailKind" AS ENUM ('email_verification', 'notification', 'order_paid', 'order_refunded');

-- CreateEnum
CREATE TYPE "EmailJobStatus" AS ENUM ('pending', 'sent', 'skipped', 'failed');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailOptOut" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PasswordResetToken" ADD COLUMN     "emailed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "EmailJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "EmailKind" NOT NULL,
    "refId" TEXT,
    "dedupeKey" TEXT,
    "driver" TEXT NOT NULL,
    "status" "EmailJobStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmailJob_dedupeKey_key" ON "EmailJob"("dedupeKey");

-- CreateIndex
CREATE INDEX "EmailJob_status_driver_availableAt_idx" ON "EmailJob"("status", "driver", "availableAt");

-- CreateIndex
CREATE INDEX "EmailJob_userId_kind_createdAt_idx" ON "EmailJob"("userId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "EmailJob_expiresAt_idx" ON "EmailJob"("expiresAt");

-- AddForeignKey
ALTER TABLE "EmailJob" ADD CONSTRAINT "EmailJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

