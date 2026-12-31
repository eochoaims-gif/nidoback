import type { ApiLocale } from '../../users/user.mapper';
import { composeMail, type MailContent } from './layout';

export interface OrderMail {
  number: number;
  service: string;
  property: string | null;
  amountCHF: number;
  /** null = cobrado, pero todavía sin activar. */
  effect: { startsAt: Date; endsAt: Date } | null;
}

type Texts = {
  dates: string;
  paid: { subject: (n: number) => string; body: (amount: string, item: string) => string; effect: (from: string, to: string) => string; pending: string; notInvoice: string };
  refunded: { subject: (n: number) => string; body: (amount: string, item: string) => string };
  label: string;
};

const TEXTS: Record<ApiLocale, Texts> = {
  es: {
    dates: 'es-ES',
    paid: {
      subject: (n) => `Pago confirmado: pedido n.º ${n}`,
      body: (amount, item) => `Hemos recibido su pago de ${amount} por ${item}.`,
      effect: (from, to) => `El servicio está vigente del ${from} al ${to}.`,
      pending: 'Todavía no hemos podido activar el servicio. Nuestro equipo lo está revisando.',
      notInvoice: 'Este correo confirma el pago y no es una factura.',
    },
    refunded: {
      subject: (n) => `Devolución del pedido n.º ${n}`,
      body: (amount, item) => `Hemos registrado la devolución de ${amount} por ${item}. Según su banco, puede tardar unos días en verla en su cuenta.`,
    },
    label: 'Ver mis compras',
  },
  en: {
    dates: 'en-GB',
    paid: {
      subject: (n) => `Payment confirmed: order no. ${n}`,
      body: (amount, item) => `We have received your payment of ${amount} for ${item}.`,
      effect: (from, to) => `The service is valid from ${from} to ${to}.`,
      pending: 'We have not been able to activate the service yet. Our team is looking into it.',
      notInvoice: 'This email confirms the payment and is not an invoice.',
    },
    refunded: {
      subject: (n) => `Refund for order no. ${n}`,
      body: (amount, item) => `We have recorded the refund of ${amount} for ${item}. Depending on your bank, it may take a few days to appear in your account.`,
    },
    label: 'View my purchases',
  },
  'de-CH': {
    dates: 'de-CH',
    paid: {
      subject: (n) => `Zahlung bestätigt: Bestellung Nr. ${n}`,
      body: (amount, item) => `Wir haben Ihre Zahlung von ${amount} für ${item} erhalten.`,
      effect: (from, to) => `Die Leistung gilt vom ${from} bis zum ${to}.`,
      pending: 'Wir konnten die Leistung noch nicht aktivieren. Unser Team prüft den Fall.',
      notInvoice: 'Diese E-Mail bestätigt die Zahlung und ist keine Rechnung.',
    },
    refunded: {
      subject: (n) => `Rückerstattung zur Bestellung Nr. ${n}`,
      body: (amount, item) => `Wir haben die Rückerstattung von ${amount} für ${item} erfasst. Je nach Bank kann es einige Tage dauern, bis sie auf Ihrem Konto erscheint.`,
    },
    label: 'Meine Käufe ansehen',
  },
  fr: {
    dates: 'fr-CH',
    paid: {
      subject: (n) => `Paiement confirmé\u202f: commande n° ${n}`,
      body: (amount, item) => `Nous avons bien reçu votre paiement de ${amount} pour ${item}.`,
      effect: (from, to) => `Le service est valable du ${from} au ${to}.`,
      pending: 'Nous n’avons pas encore pu activer le service. Notre équipe examine la situation.',
      notInvoice: 'Cet e-mail confirme le paiement et ne constitue pas une facture.',
    },
    refunded: {
      subject: (n) => `Remboursement de la commande n° ${n}`,
      body: (amount, item) => `Nous avons enregistré le remboursement de ${amount} pour ${item}. Selon votre banque, il peut mettre quelques jours à apparaître sur votre compte.`,
    },
    label: 'Voir mes achats',
  },
  it: {
    dates: 'it-CH',
    paid: {
      subject: (n) => `Pagamento confermato: ordine n. ${n}`,
      body: (amount, item) => `Abbiamo ricevuto il suo pagamento di ${amount} per ${item}.`,
      effect: (from, to) => `Validità del servizio: dal ${from} al ${to}.`,
      pending: 'Non abbiamo ancora potuto attivare il servizio. Il nostro team sta verificando.',
      notInvoice: 'Questa e-mail conferma il pagamento e non costituisce una fattura.',
    },
    refunded: {
      subject: (n) => `Rimborso dell’ordine n. ${n}`,
      body: (amount, item) => `Abbiamo registrato il rimborso di ${amount} per ${item}. A seconda della sua banca, possono trascorrere alcuni giorni prima che compaia sul suo conto.`,
    },
    label: 'Vedi i miei acquisti',
  },
};

const describe = (order: OrderMail) => (order.property ? `«${order.service}» (${order.property})` : `«${order.service}»`);
const money = (amount: number) => `CHF ${amount.toFixed(2)}`;

export function orderPaidEmail(locale: ApiLocale, name: string, order: OrderMail, url: string): MailContent {
  const { paid, dates, label } = TEXTS[locale];
  const day = (date: Date) => new Intl.DateTimeFormat(dates, { dateStyle: 'long', timeZone: 'Europe/Zurich' }).format(date);
  return composeMail(locale, {
    name,
    subject: paid.subject(order.number),
    paragraphs: [
      paid.body(money(order.amountCHF), describe(order)),
      order.effect ? paid.effect(day(order.effect.startsAt), day(order.effect.endsAt)) : paid.pending,
      paid.notInvoice,
    ],
    action: { label, url },
  });
}

export function orderRefundedEmail(locale: ApiLocale, name: string, order: OrderMail, url: string): MailContent {
  const { refunded, label } = TEXTS[locale];
  return composeMail(locale, {
    name, subject: refunded.subject(order.number), paragraphs: [refunded.body(money(order.amountCHF), describe(order))], action: { label, url },
  });
}
