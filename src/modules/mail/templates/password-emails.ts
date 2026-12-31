import type { ApiLocale } from '../../users/user.mapper';
import type { MailMessage } from '../mailer';
import { htmlFromText } from './layout';

/*
 * Textos de los correos de contraseña en los idiomas de Nido.
 * Se elige según `User.language`. de-CH usa «ss» (sin «ß»), como el frontend; it usa «Lei»; fr usa «vous»
 * y el espacio fino antes de «:», «?» y «!» (U+202F), según la tipografía francesa.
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
  fr: ({ name, url, ttlMinutes }) => ({
    subject: 'Réinitialisez votre mot de passe Nido',
    text: `Bonjour ${name},\n\nNous avons reçu une demande de réinitialisation du mot de passe de votre compte Nido.\nOuvrez ce lien pour en choisir un nouveau (il expire dans ${ttlMinutes} minutes et ne peut être utilisé qu’une seule fois)\u202f:\n\n${url}\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail\u202f: votre mot de passe ne sera pas modifié.\n\nL’équipe Nido`,
  }),
  it: ({ name, url, ttlMinutes }) => ({
    subject: 'Reimposti la sua password Nido',
    text: `Buongiorno ${name},\n\nAbbiamo ricevuto una richiesta di reimpostazione della password del suo account Nido.\nApra questo link per sceglierne una nuova (scade tra ${ttlMinutes} minuti e può essere utilizzato una sola volta):\n\n${url}\n\nSe non è stato lei a richiederlo, ignori questa e-mail: la sua password non cambierà.\n\nIl team di Nido`,
  }),
};

const RESET_LABEL: Record<ApiLocale, string> = {
  es: 'Elegir una contraseña nueva', en: 'Choose a new password', 'de-CH': 'Neues Passwort wählen', fr: 'Choisir un nouveau mot de passe',
  it: 'Scegli una nuova password',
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
  fr: (name) => ({
    subject: 'Votre mot de passe Nido a été modifié',
    text: `Bonjour ${name},\n\nLe mot de passe de votre compte Nido vient d’être modifié et toutes les sessions ouvertes ont été fermées.\nSi vous n’êtes pas à l’origine de cette modification, réinitialisez-le immédiatement via «\u202fMot de passe oublié\u202f?\u202f» et contactez-nous.\n\nL’équipe Nido`,
  }),
  it: (name) => ({
    subject: 'La sua password Nido è stata modificata',
    text: `Buongiorno ${name},\n\nLa password del suo account Nido è appena stata modificata e tutte le sessioni aperte sono state chiuse.\nSe non è stato lei, la reimposti subito tramite «Password dimenticata?» e ci contatti.\n\nIl team di Nido`,
  }),
};

export function passwordResetEmail(to: string, locale: ApiLocale, params: ResetParams): MailMessage {
  const { subject, text } = RESET[locale](params);
  return { to, subject, text, html: htmlFromText(locale, subject, text, { label: RESET_LABEL[locale], url: params.url }) };
}

export function passwordChangedEmail(to: string, locale: ApiLocale, name: string): MailMessage {
  const { subject, text } = CHANGED[locale](name);
  return { to, subject, text, html: htmlFromText(locale, subject, text) };
}
