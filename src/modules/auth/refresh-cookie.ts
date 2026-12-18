import type { CookieOptions, Response } from 'express';
import type { Role } from '../../generated/prisma/client';

export const REFRESH_COOKIE = 'nido_refresh';
/** La cookie de refresco solo viaja a las rutas de autenticación, nunca al resto de la API. */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

/**
 * Indicio de sesión para el frontend (Next.js `proxy.ts`): permite redirigir al login
 * antes de pintar /dashboard o /admin. NO es una credencial ni concede acceso:
 * su valor (el rol) no está firmado y toda autorización real la hace la API con el JWT.
 */
export const SESSION_HINT_COOKIE = 'nido_auth';

function cookieDomain(): string | undefined {
  // Necesario en producción si API y web están en subdominios distintos (p. ej. ".nido.ch").
  return process.env.COOKIE_DOMAIN || undefined;
}

function baseOptions(path: string, sameSite: CookieOptions['sameSite']): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite,
    path,
    domain: cookieDomain(),
  };
}

export function setSessionCookies(response: Response, token: string, expiresAt: Date, role: Role): void {
  response.cookie(REFRESH_COOKIE, token, { ...baseOptions(REFRESH_COOKIE_PATH, 'strict'), expires: expiresAt });
  response.cookie(SESSION_HINT_COOKIE, role, { ...baseOptions('/', 'lax'), expires: expiresAt });
}

export function clearSessionCookies(response: Response): void {
  response.clearCookie(REFRESH_COOKIE, baseOptions(REFRESH_COOKIE_PATH, 'strict'));
  response.clearCookie(SESSION_HINT_COOKIE, baseOptions('/', 'lax'));
}
