import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';

/** Cabeceras que nunca salen hacia el servicio de monitorización. */
const SENSITIVE_HEADERS = ['authorization', 'cookie', 'set-cookie', 'x-forwarded-for', 'x-real-ip'];

let enabled = false;

/**
 * Monitorización de errores (Sentry u otro servicio compatible con su SDK), opcional:
 * solo se activa si existe SENTRY_DSN. Envía únicamente errores 5xx y fallos no controlados, sin datos
 * personales: ni cuerpo de la petición, ni cookies, ni cabecera Authorization, ni IP del usuario.
 */
export function initErrorReporting(env: NodeJS.ProcessEnv = process.env): boolean {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return (enabled = false);
  Sentry.init({
    dsn,
    environment: env.SENTRY_ENVIRONMENT?.trim() || env.NODE_ENV || 'development',
    release: env.RENDER_GIT_COMMIT || undefined, // Render expone el commit desplegado
    // Sin datos personales: ni usuario, ni cookies, ni cabeceras, ni cuerpos, ni parámetros de la URL.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    tracesSampleRate: 0,
    beforeSend: scrubEvent,
  });
  return (enabled = true);
}

export function isErrorReportingEnabled(): boolean {
  return enabled;
}

/** Envía un error inesperado (no hace nada si la monitorización está desactivada). */
export function reportError(error: unknown, context: { method?: string; path?: string } = {}): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    if (context.method || context.path) scope.setContext('request', { method: context.method, path: context.path });
    Sentry.captureException(error);
  });
}

/** Elimina datos personales y secretos antes de enviar el evento. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
    const headers = event.request.headers ?? {};
    for (const name of Object.keys(headers)) {
      if (SENSITIVE_HEADERS.includes(name.toLowerCase())) delete headers[name];
    }
  }
  if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
  return event;
}
