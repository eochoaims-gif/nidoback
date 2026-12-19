-- CRUD de planes: textos por idioma y marca de plan del catálogo inicial.
ALTER TABLE "Plan" ADD COLUMN "builtIn" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Plan" ADD COLUMN "content" JSONB;
UPDATE "Plan" SET "builtIn" = true WHERE "id" IN ('private', 'starter', 'business', 'enterprise');

-- Bloqueo de cuentas por un administrador.
ALTER TABLE "User" ADD COLUMN "blockedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "blockedReason" TEXT;
