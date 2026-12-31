import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';

/** Eventos relevantes para detectar ataques y saber quién hizo qué (OWASP A09, ISO/IEC 25010). */
export const SECURITY_EVENTS = [
  'login_failed', 'account_locked', 'login_while_locked', 'login_while_blocked',
  'login_success', 'google_linked', 'admin_login', 'refresh_token_reuse', 'session_revoked_token', 'password_changed',
  'password_change_failed', 'password_reset_requested', 'password_reset_completed', 'password_reset_invalid_token',
  'access_forbidden', 'account_deleted', 'account_deleted_by_admin', 'account_deletion_failed', 'account_deletion_requested',
  'account_data_exported', 'account_blocked', 'account_unblocked', 'admin_invited',
  'admin_invitation_renewed', 'admin_revoked', 'identity_document_viewed', 'property_document_viewed', 'verification_reviewed',
  'advertiser_plan_assigned',
] as const;
export type SecurityEvent = (typeof SECURITY_EVENTS)[number];

/** Conservación del registro. Debe coincidir con el disparador de la migración `security_audit_log`. */
export const AUDIT_RETENTION_DAYS = 365;

export interface SecurityEventContext {
  /** Cuenta afectada. */
  userId?: string;
  /** Administrador que lo hizo, si no fue la propia cuenta. */
  actorId?: string;
  email?: string;
  ip?: string;
  path?: string;
  detail?: string;
}

/** `maja.keller@example.com` → `m***@example.com`: identifica sin guardar el correo completo. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

/**
 * Registro de eventos de seguridad: una línea JSON por evento (fácil de enviar a un SIEM) y una fila en
 * `SecurityAuditLog`, que no se puede modificar. Si la base falla, el evento queda en el log y la petición sigue.
 * Nunca incluye contraseñas, tokens ni el correo completo; los valores libres se recortan
 * y se limpian de saltos de línea para evitar inyección en los logs.
 */
@Injectable()
export class SecurityEvents implements OnModuleDestroy {
  private readonly logger = new Logger('Security');
  private readonly pending = new Set<Promise<unknown>>();

  constructor(private readonly prisma: PrismaService) {}

  /** Al apagar, espera a que se guarde lo pendiente. */
  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.pending);
  }

  record(event: SecurityEvent, context: SecurityEventContext = {}): void {
    const entry: Record<string, string> = { event, at: new Date().toISOString() };
    if (context.userId) entry.userId = clean(context.userId);
    if (context.actorId) entry.actorId = clean(context.actorId);
    if (context.email) entry.email = clean(maskEmail(context.email));
    if (context.ip) entry.ip = clean(context.ip);
    if (context.path) entry.path = clean(context.path);
    if (context.detail) entry.detail = clean(context.detail);
    this.logger.warn(JSON.stringify(entry));

    const { at, ...row } = entry;
    const write = this.prisma.securityAuditLog
      .create({ data: { ...row, event, createdAt: at } })
      .catch((error: unknown) => this.logger.error(`No se pudo guardar el evento ${event} en la auditoría: ${error instanceof Error ? error.name : 'error'}`))
      .finally(() => this.pending.delete(write));
    this.pending.add(write);
  }

  @Cron(CronExpression.EVERY_DAY_AT_5AM, { name: 'security-audit-retention', timeZone: 'Europe/Zurich' })
  async purgeExpired(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    return (await this.prisma.securityAuditLog.deleteMany({ where: { createdAt: { lt: cutoff } } })).count;
  }
}

function clean(value: string): string {
  return value.replace(/[\r\n\t]/g, ' ').slice(0, 200);
}
