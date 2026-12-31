import { webUrl } from './web-url';

describe('webUrl', () => {
  it.each([
    ['https://nido.ch/{locale}/restablecer-contrasena', 'de_CH', 'https://nido.ch/de-CH/dashboard'],
    ['https://nido.ch/{locale}/restablecer-contrasena', 'it', 'https://nido.ch/it/dashboard'],
    ['http://localhost:3000/{locale}/restablecer-contrasena', 'es', 'http://localhost:3000/es/dashboard'],
  ] as const)('usa el dominio de la web y el idioma: %s', (base, locale, expected) => {
    expect(webUrl(base, locale, '/dashboard')).toBe(expected);
  });
});
