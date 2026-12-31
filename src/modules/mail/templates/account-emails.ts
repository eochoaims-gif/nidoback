import type { ApiLocale } from '../../users/user.mapper';
import { composeMail, type MailContent } from './layout';

type VerifyTexts = { subject: string; intro: string; label: string; ignore: string };

const VERIFY: Record<ApiLocale, VerifyTexts> = {
  es: {
    subject: 'Confirme su correo en Nido',
    intro: 'Confirme que esta dirección es suya. El enlace caduca en 24 horas.',
    label: 'Confirmar mi correo',
    ignore: 'Si no creó una cuenta en Nido, ignore este correo.',
  },
  en: {
    subject: 'Confirm your email address for Nido',
    intro: 'Please confirm that this address is yours. The link expires in 24 hours.',
    label: 'Confirm my email',
    ignore: 'If you did not create a Nido account, ignore this email.',
  },
  'de-CH': {
    subject: 'Bestätigen Sie Ihre E-Mail-Adresse bei Nido',
    intro: 'Bitte bestätigen Sie, dass diese Adresse Ihnen gehört. Der Link läuft in 24 Stunden ab.',
    label: 'E-Mail-Adresse bestätigen',
    ignore: 'Falls Sie kein Nido-Konto erstellt haben, ignorieren Sie diese E-Mail.',
  },
  fr: {
    subject: 'Confirmez votre adresse e-mail sur Nido',
    intro: 'Veuillez confirmer que cette adresse est bien la vôtre. Le lien expire dans 24 heures.',
    label: 'Confirmer mon adresse',
    ignore: 'Si vous n’avez pas créé de compte Nido, ignorez cet e-mail.',
  },
  it: {
    subject: 'Confermi il suo indirizzo e-mail su Nido',
    intro: 'La preghiamo di confermare che questo indirizzo è suo. Il link scade tra 24 ore.',
    label: 'Conferma il mio indirizzo',
    ignore: 'Se non ha creato un account Nido, ignori questa e-mail.',
  },
};

export function verificationEmail(locale: ApiLocale, name: string, url: string): MailContent {
  const t = VERIFY[locale];
  return composeMail(locale, { name, subject: t.subject, paragraphs: [t.intro, t.ignore], action: { label: t.label, url } });
}

const NOTICE: Record<ApiLocale, { label: string; note: string }> = {
  es: { label: 'Ver en Nido', note: 'Recibe este aviso porque tiene una cuenta en Nido. Puede elegir qué avisos recibir por correo en su cuenta.' },
  en: { label: 'View on Nido', note: 'You are receiving this because you have a Nido account. You can choose which emails to receive in your account.' },
  'de-CH': { label: 'Auf Nido ansehen', note: 'Sie erhalten diese Nachricht, weil Sie ein Nido-Konto haben. In Ihrem Konto können Sie wählen, welche E-Mails Sie erhalten.' },
  fr: { label: 'Voir sur Nido', note: 'Vous recevez ce message car vous avez un compte Nido. Vous pouvez choisir dans votre compte les e-mails que vous souhaitez recevoir.' },
  it: { label: 'Vedi su Nido', note: 'Riceve questo messaggio perché ha un account Nido. Nel suo account può scegliere quali e-mail ricevere.' },
};

/** Aviso de la bandeja, enviado también por correo. */
export function noticeEmail(locale: ApiLocale, name: string, notice: { title: string; body: string }, url: string): MailContent {
  const t = NOTICE[locale];
  return composeMail(locale, { name, subject: notice.title, paragraphs: [notice.body], action: { label: t.label, url }, note: t.note });
}
