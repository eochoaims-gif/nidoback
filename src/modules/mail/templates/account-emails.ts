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

type DeletionTexts = { subject: string; intro: string; effect: string; expiry: (minutes: number) => string; label: string; ignore: string };

const DELETION: Record<ApiLocale, DeletionTexts> = {
  es: {
    subject: 'Confirme la eliminación de su cuenta de Nido',
    intro: 'Recibimos una solicitud para eliminar su cuenta de Nido. Abra el enlace para revisarla y confirmarla: abrirlo no elimina nada todavía.',
    effect: 'Al confirmar, se borrarán para siempre su cuenta, sus anuncios y sus archivos.',
    expiry: (minutes) => `El enlace caduca en ${minutes} minutos y solo se puede usar una vez.`,
    label: 'Revisar y eliminar mi cuenta',
    ignore: 'Si no fue usted, no abra el enlace y cambie su contraseña: alguien pudo entrar en su cuenta.',
  },
  en: {
    subject: 'Confirm the deletion of your Nido account',
    intro: 'We received a request to delete your Nido account. Open the link to review and confirm it: opening it does not delete anything yet.',
    effect: 'Once you confirm, your account, listings and files will be permanently deleted.',
    expiry: (minutes) => `The link expires in ${minutes} minutes and can only be used once.`,
    label: 'Review and delete my account',
    ignore: 'If this wasn’t you, do not open the link and change your password: someone may have accessed your account.',
  },
  'de-CH': {
    subject: 'Bestätigen Sie die Löschung Ihres Nido-Kontos',
    intro: 'Wir haben eine Anfrage erhalten, Ihr Nido-Konto zu löschen. Öffnen Sie den Link, um sie zu prüfen und zu bestätigen. Beim Öffnen wird noch nichts gelöscht.',
    effect: 'Nach der Bestätigung werden Ihr Konto, Ihre Inserate und Ihre Dateien endgültig gelöscht.',
    expiry: (minutes) => `Der Link läuft in ${minutes} Minuten ab und kann nur einmal verwendet werden.`,
    label: 'Prüfen und Konto löschen',
    ignore: 'Falls Sie das nicht waren, öffnen Sie den Link nicht und ändern Sie Ihr Passwort: Möglicherweise hatte jemand Zugriff auf Ihr Konto.',
  },
  fr: {
    subject: 'Confirmez la suppression de votre compte Nido',
    intro: 'Nous avons reçu une demande de suppression de votre compte Nido. Ouvrez le lien pour la vérifier et la confirmer\u202f: l’ouvrir ne supprime encore rien.',
    effect: 'Après confirmation, votre compte, vos annonces et vos fichiers seront définitivement supprimés.',
    expiry: (minutes) => `Le lien expire dans ${minutes} minutes et ne peut être utilisé qu’une seule fois.`,
    label: 'Vérifier et supprimer mon compte',
    ignore: 'Si vous n’êtes pas à l’origine de cette demande, n’ouvrez pas le lien et changez votre mot de passe\u202f: quelqu’un a peut-être accédé à votre compte.',
  },
  it: {
    subject: 'Confermi l’eliminazione del suo account Nido',
    intro: 'Abbiamo ricevuto una richiesta di eliminazione del suo account Nido. Apra il link per verificarla e confermarla: aprirlo non elimina ancora niente.',
    effect: 'Dopo la conferma, il suo account, i suoi annunci e i suoi file saranno eliminati definitivamente.',
    expiry: (minutes) => `Il link scade tra ${minutes} minuti e può essere utilizzato una sola volta.`,
    label: 'Verifica ed elimina il mio account',
    ignore: 'Se non è stato lei, non apra il link e cambi la password: qualcuno potrebbe aver avuto accesso al suo account.',
  },
};

export function accountDeletionEmail(locale: ApiLocale, name: string, url: string, ttlMinutes: number): MailContent {
  const t = DELETION[locale];
  return composeMail(locale, { name, subject: t.subject, paragraphs: [t.intro, t.effect, t.expiry(ttlMinutes), t.ignore], action: { label: t.label, url } });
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
