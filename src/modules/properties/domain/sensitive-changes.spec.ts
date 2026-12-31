import { Operation } from '../../../generated/prisma/client';
import { comparePrices, isPriceDrop, publicContactChanged, toPendingCheck } from './sensitive-changes';

const contact = { useRegistrationContact: false, contactEmail: 'ana@nido.test', contactPhone: '+41440000000', whatsappPhone: '' };

describe('isPriceDrop', () => {
  it.each([
    [1_000_000, 800_000, true], // exactamente el 20 %
    [1_000_000, 800_001, false],
    [1_000_000, 1, true],
    [1_000_000, 1_500_000, false],
    [999, 799, true], // 20,02 %
    [999, 800, false], // 19,9 %
    [2_147_483_647, 1_717_986_917, true], // máximo de la columna, sin desbordar
    [null, 100, false],
    [1000, null, false],
  ])('de %p a %p → %p', (reference, price, expected) => {
    expect(isPriceDrop(reference, price)).toBe(expected);
  });
});

describe('comparePrices', () => {
  const property = { operation: Operation.ambas, salePrice: 1000, rentPrice: 100, approvedSalePrice: 1000, approvedRentPrice: 100 };

  it('venta y alquiler se comparan por separado', () => {
    expect(comparePrices(property).dropped).toBe(false);
    expect(comparePrices({ ...property, rentPrice: 80 }).dropped).toBe(true);
    expect(comparePrices({ ...property, salePrice: 700 }).dropped).toBe(true);
  });

  it('no mira el precio que no se muestra', () => {
    expect(comparePrices({ ...property, operation: Operation.venta, rentPrice: 1 })).toEqual({ dropped: false, references: {} });
    expect(comparePrices({ ...property, operation: Operation.arriendo, salePrice: 1 })).toEqual({ dropped: false, references: {} });
  });

  it('un precio sin referencia toma el actual y no marca', () => {
    expect(comparePrices({ ...property, approvedRentPrice: null, rentPrice: 5 })).toEqual({ dropped: false, references: { approvedRentPrice: 5 } });
  });
});

describe('publicContactChanged', () => {
  const account = '+41791112233';

  it.each([
    ['correo', { contactEmail: 'otro@nido.test' }],
    ['teléfono', { contactPhone: '+41449999999' }],
    ['teléfono vacío', { contactPhone: '' }],
    ['WhatsApp', { whatsappPhone: '+41798887766' }],
    ['pasar al teléfono de la cuenta', { useRegistrationContact: true }],
  ])('detecta: %s', (_name, change) => {
    expect(publicContactChanged(contact, { ...contact, ...change }, account)).toBe(true);
  });

  it('no marca lo que el público no ve', () => {
    expect(publicContactChanged(contact, { ...contact }, account)).toBe(false);
    // Con el teléfono de la cuenta, el propio del anuncio no se publica.
    const linked = { ...contact, useRegistrationContact: true };
    expect(publicContactChanged(linked, { ...linked, contactPhone: '+41449999999' }, account)).toBe(false);
    // La cuenta no tiene teléfono: se sigue publicando el del anuncio.
    expect(publicContactChanged(contact, linked, null)).toBe(false);
    // Mismo WhatsApp escrito de otra forma.
    expect(publicContactChanged({ ...contact, whatsappPhone: '079 888 77 66' }, { ...contact, whatsappPhone: '+41798887766' }, null)).toBe(false);
  });
});

describe('toPendingCheck', () => {
  const pending = { pendingCheckSince: new Date('2026-12-31T10:00:00Z'), pendingCheckReasons: ['contact'] };

  it('solo cuenta en anuncios publicados y pausados', () => {
    expect(toPendingCheck({ ...pending, status: 'published' })).toEqual({ since: '2026-12-31T10:00:00.000Z', reasons: ['contact'] });
    expect(toPendingCheck({ ...pending, status: 'paused' })).not.toBeNull();
    for (const status of ['draft', 'in_review', 'suspended', 'expired', 'sold'] as const) expect(toPendingCheck({ ...pending, status })).toBeNull();
    expect(toPendingCheck({ status: 'published', pendingCheckSince: null, pendingCheckReasons: [] })).toBeNull();
  });
});
