import { FAKE_SIGNATURE_HEADER, FakePaymentProvider } from './fake-payment.provider';
import { DisabledPaymentProvider, InvalidPaymentSignatureError } from './payment-provider';

describe('proveedores de pago', () => {
  const body = Buffer.from(JSON.stringify({ eventId: 'e1', type: 'paid', orderId: 'o1', amountRappen: 4900, currency: 'CHF' }));

  it('sin proveedor no se crean pagos ni se aceptan avisos', async () => {
    const provider = new DisabledPaymentProvider();
    expect(provider.enabled).toBe(false);
    await expect(provider.createCheckout()).rejects.toThrow();
    expect(() => provider.parseNotice()).toThrow(InvalidPaymentSignatureError);
  });

  it('el simulado solo acepta avisos con su propia firma', () => {
    const provider = new FakePaymentProvider('http://localhost:4000/api/v1');
    expect(provider.parseNotice(body, { [FAKE_SIGNATURE_HEADER]: provider.sign(body) })).toMatchObject({ eventId: 'e1', amountRappen: 4900 });
    const other = new FakePaymentProvider('http://localhost:4000/api/v1');
    for (const headers of [{}, { [FAKE_SIGNATURE_HEADER]: 'x' }, { [FAKE_SIGNATURE_HEADER]: other.sign(body) }]) {
      expect(() => provider.parseNotice(body, headers)).toThrow(InvalidPaymentSignatureError);
    }
    // Un cuerpo modificado con la firma del original.
    expect(() => provider.parseNotice(Buffer.from(`${body.toString()} `), { [FAKE_SIGNATURE_HEADER]: provider.sign(body) })).toThrow(InvalidPaymentSignatureError);
  });
});
