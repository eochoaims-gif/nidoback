import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { type Checkout, type CheckoutRequest, InvalidPaymentSignatureError, type PaymentNotice, PaymentProvider } from './payment-provider';

export const FAKE_SIGNATURE_HEADER = 'x-fake-signature';

/** Simula un proveedor en desarrollo y pruebas, sin dinero real. `validateEnv` lo rechaza en producción. */
export class FakePaymentProvider extends PaymentProvider {
  readonly id = 'fake';
  readonly enabled = true;
  /** Nueva en cada arranque: nadie puede firmar avisos desde fuera. */
  private readonly secret = randomBytes(32);
  private readonly returnUrls = new Map<string, string>();

  constructor(private readonly apiUrl: string) {
    super();
  }

  createCheckout(request: CheckoutRequest): Promise<Checkout> {
    this.returnUrls.set(request.orderId, request.returnUrl);
    return Promise.resolve({ reference: `fake_${request.orderId}`, url: `${this.apiUrl}/payments/fake/checkout/${request.orderId}` });
  }

  parseNotice(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): PaymentNotice {
    const received = Buffer.from(String(headers[FAKE_SIGNATURE_HEADER] ?? ''));
    const expected = Buffer.from(this.sign(rawBody));
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw new InvalidPaymentSignatureError();
    return JSON.parse(rawBody.toString('utf8')) as PaymentNotice;
  }

  /** Si la API se reinició desde que se creó el pago, vuelve a la raíz. */
  returnUrl(orderId: string): string {
    return this.returnUrls.get(orderId) ?? '/';
  }

  sign(rawBody: Buffer | string): string {
    return createHmac('sha256', this.secret).update(rawBody).digest('hex');
  }
}
