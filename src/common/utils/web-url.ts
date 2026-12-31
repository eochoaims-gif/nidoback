import type { Locale } from '../../generated/prisma/client';

/** Segmento de idioma en las rutas de la web. */
export const LOCALE_SEGMENT: Record<Locale, string> = { es: 'es', en: 'en', de_CH: 'de-CH', fr: 'fr', it: 'it' };

/** Enlace a una página de la web. El dominio es el de PASSWORD_RESET_URL, que en producción ya exige https. */
export function webUrl(passwordResetUrl: string, locale: Locale, path: string): string {
  return `${new URL(passwordResetUrl.replace('{locale}', LOCALE_SEGMENT[locale])).origin}/${LOCALE_SEGMENT[locale]}${path}`;
}
