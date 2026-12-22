import { Injectable, Logger } from '@nestjs/common';

/** Eventos relevantes para detectar ataques (OWASP A09: registro y monitorización). */
export type SecurityEvent =
  | 'login_failed'
  | 'account_locked'
  | 'login_while_locked'
  | 'refresh_token_reuse'
  | 'session_revoked_token'
  | 'password_changed'
  | 'password_reset_requested'
  | 'password_reset_completed'
  | 'password_reset_invalid_token'
  | 'access_forbidden'
  | 'account_deleted'
  | 'account_deleted_by_admin'
  | 'account_blocked'
  | 'account_unblocked'
  | 'login_while_blocked'
  | 'admin_invited'
  | 'admin_invitation_renewed'
  | 'admin_revoked';

export interface SecurityEventContext {
  userId?: string;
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
 * Registro de eventos de seguridad en una línea JSON por evento (fácil de enviar a un SIEM).
 * Nunca incluye contraseñas, tokens ni el correo completo; los valores libres se recortan
 * y se limpian de saltos de línea para evitar inyección en los logs.
 */
@Injectable()
export class SecurityEvents {
  private readonly logger = new Logger('Security');

  record(event: SecurityEvent, context: SecurityEventContext = {}): void {
    const entry: Record<string, string> = { event, at: new Date().toISOString() };
    if (context.userId) entry.userId = clean(context.userId);
    if (context.email) entry.email = clean(maskEmail(context.email));
    if (context.ip) entry.ip = clean(context.ip);
    if (context.path) entry.path = clean(context.path);
    if (context.detail) entry.detail = clean(context.detail);
    this.logger.warn(JSON.stringify(entry));
  }
}

function clean(value: string): string {
  return value.replace(/[\r\n\t]/g, ' ').slice(0, 200);
}
