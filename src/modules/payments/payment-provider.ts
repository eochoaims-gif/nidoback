import type { ApiLocale } from '../users/user.mapper';

export interface CheckoutRequest {
  orderId: string;
  orderNumber: number;
  /** CHF enteros. */
  amountCHF: number;
  description: string;
  locale: ApiLocale;
  /** Página de Nido a la que vuelve el usuario, pague o no. */
  returnUrl: string;
  /** Después de esta fecha no se debe poder pagar. */
  expiresAt: Date;
}

export interface Checkout {
  /** Id del pago en el proveedor. */
  reference: string;
  /** Página del proveedor donde se paga. */
  url: string;
}

export type PaymentEventType = 'paid' | 'failed' | 'cancelled' | 'refunded';

export interface PaymentNotice {
  /** Id único del aviso: si se repite, se ignora. */
  eventId: string;
  /** `refunded` solo para la devolución completa. */
  type: PaymentEventType;
  /** El que se envió en `CheckoutRequest`. */
  orderId: string;
  /** Importe en céntimos. Obligatorio en `paid`. */
  amountRappen: number | null;
  currency: string;
}

/** Firma ausente o incorrecta: el aviso no viene del proveedor. */
export class InvalidPaymentSignatureError extends Error {}

/**
 * Puerto del proveedor de pagos (patrón Strategy, como `StorageProvider`). Un proveedor nuevo solo implementa esta clase:
 * los pedidos no saben cuál se usa. Los datos de la tarjeta nunca pasan por la API.
 */
export abstract class PaymentProvider {
  abstract readonly id: string;
  /** `false` = no se puede comprar. */
  abstract readonly enabled: boolean;
  /** Con un límite de espera propio, muy por debajo de un minuto. */
  abstract createCheckout(request: CheckoutRequest): Promise<Checkout>;
  /** Verifica la firma sobre el cuerpo sin procesar y traduce el aviso. `null` = aviso que no interesa. */
  abstract parseNotice(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): PaymentNotice | null;
}

/** Sin proveedor elegido: todo funciona menos comprar. */
export class DisabledPaymentProvider extends PaymentProvider {
  readonly id = 'none';
  readonly enabled = false;

  createCheckout(): Promise<Checkout> {
    return Promise.reject(new Error('No hay proveedor de pagos configurado.'));
  }

  parseNotice(): PaymentNotice | null {
    throw new InvalidPaymentSignatureError();
  }
}
