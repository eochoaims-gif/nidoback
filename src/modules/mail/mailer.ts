/** Mensaje de correo ya redactado (texto plano; `html` opcional). */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Puerto de envío de correo (patrón Strategy, como el almacenamiento).
 * Para producción basta con añadir otro driver (SMTP, SES, Postmark…) y elegirlo con MAIL_DRIVER.
 */
export abstract class Mailer {
  abstract send(message: MailMessage): Promise<void>;
}
