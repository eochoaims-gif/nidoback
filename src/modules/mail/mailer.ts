/** Mensaje de correo ya redactado (texto plano; `html` opcional). */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Estable entre reintentos: si el proveedor lo admite, evita enviar dos veces el mismo correo. */
  idempotencyKey?: string;
}

/** El proveedor rechaza el correo y repetirlo no serviría de nada (dirección no válida, contenido rechazado…). */
export class PermanentMailError extends Error {}

/**
 * Puerto de envío de correo (patrón Strategy, como el almacenamiento y los pagos).
 * Un proveedor nuevo implementa esta clase, se añade a `mail.module.ts` y se elige con MAIL_DRIVER.
 * `send` debe tener un límite de espera propio (10 s), lanzar `PermanentMailError` si no tiene sentido
 * reintentar y cualquier otro error si el fallo es pasajero.
 */
export abstract class Mailer {
  /** Cada envío pendiente recuerda con qué driver se creó: otro entorno con la misma base no lo toca. */
  abstract readonly id: string;
  /** `false` = no se envía nada: no se encolan correos ni se ofrece la verificación. */
  abstract readonly enabled: boolean;
  abstract send(message: MailMessage): Promise<void>;
}

const RETRY_DELAYS_MS = [1_000, 5_000];

/**
 * Para correos con un enlace secreto: no pasan por la cola (guardaría el enlace en la base), así que se
 * reintentan aquí. Si el proceso cae, el usuario puede pedir otro enlace.
 */
export async function sendWithRetry(mailer: Mailer, message: MailMessage, delays: readonly number[] = RETRY_DELAYS_MS): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await mailer.send(message);
    } catch (error) {
      if (error instanceof PermanentMailError || attempt >= delays.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}
