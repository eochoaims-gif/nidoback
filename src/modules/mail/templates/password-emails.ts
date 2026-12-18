import type { ApiLocale } from '../../users/user.mapper';
import type { MailMessage } from '../mailer';

/*
 * Textos de los correos de contraseña en los tres idiomas de Nido.
 * Se elige según `User.language`. de-CH usa «ss» (sin «ß»), como el frontend.
 */

type ResetParams = { name: string; url: string; ttlMinutes: number };

const RESET: Record<ApiLocale, (p: ResetParams) => Omit<MailMessage, 'to'>> = {
  es: ({ name, url, ttlMinutes }) => ({
    subject: 'Restablezca su contraseña de Nido',
    text: `Hola, ${name}:\n\nRecibimos una solicitud para restablecer la contraseña de su cuenta de Nido.\nAbra este enlace para elegir una nueva (caduca en ${ttlMinutes} minutos y solo se puede usar una vez):\n\n${url}\n\nSi no fue usted, ignore este correo: su contraseña no cambiará.\n\nEquipo de Nido`,
  }),
  en: ({ name, url, ttlMinutes }) => ({
    subject: 'Reset your Nido password',
    text: `Hello ${name},\n\nWe received a request to reset the password for your Nido account.\nOpen this link to choose a new one (it expires in ${ttlMinutes} minutes and can only be used once):\n\n${url}\n\nIf this wasn't you, ignore this email: your password will not change.\n\nThe Nido team`,
  }),
  'de-CH': ({ name, url, ttlMinutes }) => ({
    subject: 'Setzen Sie Ihr Nido-Passwort zurück',
    text: `Guten Tag ${name}\n\nWir haben eine Anfrage erhalten, das Passwort Ihres Nido-Kontos zurückzusetzen.\nÖffnen Sie diesen Link, um ein neues zu wählen (er läuft in ${ttlMinutes} Minuten ab und kann nur einmal verwendet werden):\n\n${url}\n\nFalls Sie das nicht waren, ignorieren Sie diese E-Mail: Ihr Passwort bleibt unverändert.\n\nIhr Nido-Team`,
  }),
};

const CHANGED: Record<ApiLocale, (name: string) => Omit<MailMessage, 'to'>> = {
  es: (name) => ({
    subject: 'Su contraseña de Nido se ha cambiado',
    text: `Hola, ${name}:\n\nLa contraseña de su cuenta de Nido se acaba de cambiar y se cerraron todas las sesiones abiertas.\nSi no fue usted, restablézcala de inmediato desde «¿Olvidó su contraseña?» y contacte con nosotros.\n\nEquipo de Nido`,
  }),
  en: (name) => ({
    subject: 'Your Nido password was changed',
    text: `Hello ${name},\n\nThe password for your Nido account was just changed and all open sessions were signed out.\nIf this wasn't you, reset it right away from "Forgot your password?" and contact us.\n\nThe Nido team`,
  }),
  'de-CH': (name) => ({
    subject: 'Ihr Nido-Passwort wurde geändert',
    text: `Guten Tag ${name}\n\nDas Passwort Ihres Nido-Kontos wurde soeben geändert und alle offenen Sitzungen wurden beendet.\nFalls Sie das nicht waren, setzen Sie es sofort über «Passwort vergessen?» zurück und kontaktieren Sie uns.\n\nIhr Nido-Team`,
  }),
};

export function passwordResetEmail(to: string, locale: ApiLocale, params: ResetParams): MailMessage {
  return { to, ...RESET[locale](params) };
}

export function passwordChangedEmail(to: string, locale: ApiLocale, name: string): MailMessage {
  return { to, ...CHANGED[locale](name) };
}
