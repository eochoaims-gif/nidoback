import type { ApiLocale } from '../../users/user.mapper';

export interface MailAction {
  label: string;
  url: string;
}

export interface MailContent {
  subject: string;
  text: string;
  html: string;
}

const GREETING: Record<ApiLocale, (name: string) => string> = {
  es: (name) => `Hola, ${name}:`,
  en: (name) => `Hello ${name},`,
  'de-CH': (name) => `Guten Tag ${name}`,
  fr: (name) => `Bonjour ${name},`,
  it: (name) => `Buongiorno ${name},`,
};
const SIGNATURE: Record<ApiLocale, string> = { es: 'Equipo de Nido', en: 'The Nido team', 'de-CH': 'Ihr Nido-Team', fr: 'L’équipe Nido', it: 'Il team di Nido' };
const BUTTON_FALLBACK: Record<ApiLocale, string> = {
  es: 'Si el botón no funciona, copie este enlace en su navegador:',
  en: 'If the button does not work, copy this link into your browser:',
  'de-CH': 'Falls die Schaltfläche nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:',
  fr: 'Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur\u202f:',
  it: 'Se il pulsante non funziona, copi questo link nel suo browser:',
};

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

/** Los datos del usuario (título de un anuncio, nombre) no pueden partir el asunto en varias cabeceras. */
export const singleLine = (value: string): string => value.replace(/\p{Cc}+/gu, ' ').trim();

/** Correo con saludo, párrafos, un botón opcional y firma, en texto y en HTML. */
export function composeMail(
  locale: ApiLocale,
  { name, subject, paragraphs, action, note }: { name: string; subject: string; paragraphs: string[]; action?: MailAction; note?: string },
): MailContent {
  const blocks = [GREETING[locale](singleLine(name)), ...paragraphs, ...(action ? [`${action.label}:\n${action.url}`] : []), SIGNATURE[locale], ...(note ? [`—\n${note}`] : [])];
  return {
    subject: singleLine(subject),
    text: blocks.join('\n\n'),
    html: page(locale, singleLine(subject), [GREETING[locale](singleLine(name)), ...paragraphs], action, note, [SIGNATURE[locale]]),
  };
}

/** Viste con el diseño de Nido un correo que ya tiene su texto. El párrafo que es solo la dirección pasa a ser el botón. */
export function htmlFromText(locale: ApiLocale, subject: string, text: string, action?: MailAction): string {
  const paragraphs = text.split('\n\n');
  const at = action ? paragraphs.indexOf(action.url) : -1;
  return at < 0
    ? page(locale, subject, paragraphs)
    : page(locale, subject, paragraphs.slice(0, at), action, undefined, paragraphs.slice(at + 1));
}

const FONT = "font-family:'Segoe UI',Helvetica,Arial,sans-serif";
const paragraph = (value: string) =>
  `<p style="margin:0 0 16px;${FONT};font-size:15px;line-height:1.6;color:#22312b">${escapeHtml(value).replace(/\n/g, '<br>')}</p>`;

/** Tablas y estilos en línea: es lo único que respetan todos los clientes de correo. Sin imágenes externas ni seguimiento. */
function page(locale: ApiLocale, title: string, before: string[], action?: MailAction, note?: string, after: string[] = []): string {
  const url = action && escapeHtml(action.url);
  const small = (value: string) => `<p style="margin:0 0 16px;${FONT};font-size:12px;line-height:1.5;color:#5d6b64">${value}</p>`;
  const button = action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="border-radius:8px;background:#173f35">` +
      `<a href="${url}" style="display:inline-block;padding:13px 24px;${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">${escapeHtml(action.label)}</a></td></tr></table>` +
      small(`${escapeHtml(BUTTON_FALLBACK[locale])}<br><a href="${url}" style="color:#173f35;word-break:break-all">${url}</a>`)
    : '';
  return `<!DOCTYPE html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f4f6f3">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f3"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dfe5e0;border-radius:12px">
<tr><td style="padding:24px 28px 0;font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:700;color:#173f35">Nido</td></tr>
<tr><td style="padding:20px 28px 12px">${before.map(paragraph).join('')}${button}${after.map(paragraph).join('')}</td></tr>
${note ? `<tr><td style="padding:16px 28px 8px;border-top:1px solid #dfe5e0">${small(escapeHtml(note).replace(/\n/g, '<br>'))}</td></tr>` : ''}
</table></td></tr></table>
</body></html>`;
}
