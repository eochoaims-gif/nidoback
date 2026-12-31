import { API_LOCALES } from '../../users/user.mapper';
import { accountDeletionEmail, noticeEmail, verificationEmail } from './account-emails';
import { composeMail, htmlFromText } from './layout';
import { orderPaidEmail, orderRefundedEmail, type OrderMail } from './order-emails';
import { passwordChangedEmail, passwordResetEmail } from './password-emails';

const URL_WITH_QUERY = 'https://nido.ch/es/x?a=1&b=2#token=abc';
const order: OrderMail = {
  number: 12, service: 'Destacado', property: 'Casa en Küsnacht', amountCHF: 49,
  effect: { startsAt: new Date('2026-12-26T23:30:00Z'), endsAt: new Date('2027-01-09T23:30:00Z') },
};

describe('plantillas de correo', () => {
  it.each(API_LOCALES)('todas llevan asunto, texto y HTML en %s, sin huecos', (locale) => {
    const mails = [
      verificationEmail(locale, 'Ana', URL_WITH_QUERY),
      accountDeletionEmail(locale, 'Ana', URL_WITH_QUERY, 60),
      noticeEmail(locale, 'Ana', { title: 'Título', body: 'Cuerpo' }, URL_WITH_QUERY),
      orderPaidEmail(locale, 'Ana', order, URL_WITH_QUERY),
      orderPaidEmail(locale, 'Ana', { ...order, effect: null, property: null }, URL_WITH_QUERY),
      orderRefundedEmail(locale, 'Ana', order, URL_WITH_QUERY),
      passwordResetEmail('a@nido.ch', locale, { name: 'Ana', url: URL_WITH_QUERY, ttlMinutes: 30 }),
    ];
    for (const mail of mails) {
      expect(mail.subject).toBeTruthy();
      expect(mail.text).toContain(URL_WITH_QUERY);
      expect(mail.html).toContain('href="https://nido.ch/es/x?a=1&amp;b=2#token=abc"');
      expect(mail.html).toContain(`<html lang="${locale}">`);
      expect(mail.text + mail.html).not.toMatch(/undefined|null|\[object|\{property\}/);
      if (locale === 'de-CH') expect(mail.text).not.toContain('ß');
    }
    expect(passwordChangedEmail('a@nido.ch', locale, 'Ana').html).toContain('Ana');
  });

  it('escapa los datos del usuario en el HTML y no deja partir el asunto', () => {
    const mail = composeMail('es', { name: '<img src=x onerror=alert(1)>', subject: 'Casa\r\nBcc: otro@x.ch', paragraphs: ['"A" & <b>B</b>'] });
    expect(mail.html).not.toMatch(/<img|<b>/);
    expect(mail.html).toContain('&quot;A&quot; &amp; &lt;b&gt;B&lt;/b&gt;');
    expect(mail.subject).toBe('Casa Bcc: otro@x.ch');
  });

  it('no carga nada de fuera: ni imágenes ni scripts', () => {
    expect(verificationEmail('es', 'Ana', URL_WITH_QUERY).html).not.toMatch(/<img|<script|<link|url\(/);
  });

  it('las fechas son las de Suiza y el importe lleva céntimos', () => {
    const { text } = orderPaidEmail('es', 'Ana', order, 'u');
    expect(text).toContain('27 de diciembre de 2026');
    expect(text).toContain('CHF 49.00');
  });

  it('en italiano, fecha y servicio salen en italiano', () => {
    const { subject, text } = orderPaidEmail('it', 'Ana', order, 'u');
    expect(subject).toBe('Pagamento confermato: ordine n. 12');
    expect(text).toContain('dal 27 dicembre 2026 al 10 gennaio 2027');
  });

  it('el enlace de un texto existente se convierte en botón y no se repite como párrafo', () => {
    const html = htmlFromText('es', 'Asunto', 'Hola\n\nhttps://nido.ch/x\n\nAdiós', { label: 'Abrir', url: 'https://nido.ch/x' });
    expect(html.match(/href="https:\/\/nido\.ch\/x"/g)).toHaveLength(2); // botón y enlace de respaldo
    expect(html.indexOf('Hola')).toBeLessThan(html.indexOf('Abrir'));
    expect(html.indexOf('Abrir')).toBeLessThan(html.indexOf('Adiós'));
  });
});
