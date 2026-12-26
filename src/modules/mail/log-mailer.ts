import { Logger } from '@nestjs/common';
import { Mailer, type MailMessage } from './mailer';

/**
 * Driver de desarrollo: escribe el correo en el log en lugar de enviarlo.
 * En producción NO escribe el contenido (contendría enlaces con tokens); solo avisa de que no se envió.
 */
export class LogMailer extends Mailer {
  readonly id = 'log';
  private readonly logger = new Logger('Mail');

  constructor(private readonly production: boolean) {
    super();
    if (production) {
      this.logger.warn('MAIL_DRIVER=log en producción: los correos NO se envían. Configure un proveedor real.');
    }
  }

  /** En producción no envía nada: tampoco se encola. */
  get enabled(): boolean {
    return !this.production;
  }

  send(message: MailMessage): Promise<void> {
    if (this.production) {
      this.logger.warn(`Correo no enviado (sin proveedor configurado): «${message.subject}».`);
    } else {
      this.logger.log(`\nPara: ${message.to}\nAsunto: ${message.subject}\n\n${message.text}\n`);
    }
    return Promise.resolve();
  }
}
