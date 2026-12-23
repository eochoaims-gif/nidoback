import { normalizePhone, whatsappNumber } from './phone';

describe('normalizePhone', () => {
  it.each([
    ['+41 79 123 45 67', '+41791234567'],
    ['0041 79 123 45 67', '+41791234567'],
    ['079 123 45 67', '+41791234567'],
    ['+49 (30) 123-4567', '+49301234567'],
    ['+57 300 123 4567', '+573001234567'],
  ])('%s → %s', (input, expected) => expect(normalizePhone(input)).toBe(expected));

  it('vacío o null significa «sin teléfono»', () => {
    expect(normalizePhone('  ')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });

  it('deja tal cual lo que no es un teléfono (la validación lo rechaza)', () => {
    expect(normalizePhone('hola')).toBe('hola');
    expect(normalizePhone('123')).toBe('123');
    expect(normalizePhone('+0 79')).toBe('+0 79');
  });
});

describe('whatsappNumber', () => {
  it.each([
    ['079 123 45 67', '+41791234567'],
    ['+41 (0)79 123 45 67', '+41791234567'],
    ['0041 79 123 45 67', '+41791234567'],
    ['+34 612 345 678', '+34612345678'],
  ])('%s → %s', (value, expected) => expect(whatsappNumber(value)).toBe(expected));

  it.each(['', '612345678', 'no tengo'])('sin prefijo deducible no hay enlace: «%s»', (value) => expect(whatsappNumber(value)).toBeNull());
});
