-- Registro de auditoría de seguridad. No destructiva: tabla nueva.
CREATE TABLE "SecurityAuditLog" (
    "id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "userId" TEXT,
    "actorId" TEXT,
    "email" TEXT,
    "ip" TEXT,
    "path" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityAuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SecurityAuditLog_createdAt_idx" ON "SecurityAuditLog"("createdAt");
CREATE INDEX "SecurityAuditLog_event_createdAt_idx" ON "SecurityAuditLog"("event", "createdAt");
CREATE INDEX "SecurityAuditLog_userId_createdAt_idx" ON "SecurityAuditLog"("userId", "createdAt");
CREATE INDEX "SecurityAuditLog_actorId_createdAt_idx" ON "SecurityAuditLog"("actorId", "createdAt");

-- Integridad: ninguna fila se puede modificar, ni borrar antes de cumplir el plazo de conservación (365 días).
CREATE FUNCTION "protect_security_audit_log"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."createdAt" < (now() AT TIME ZONE 'UTC') - INTERVAL '365 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'SecurityAuditLog es de solo inserción';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SecurityAuditLog_protect" BEFORE UPDATE OR DELETE ON "SecurityAuditLog"
FOR EACH ROW EXECUTE FUNCTION "protect_security_audit_log"();
