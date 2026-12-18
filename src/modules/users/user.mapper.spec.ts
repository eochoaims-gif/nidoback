import { Locale } from '../../generated/prisma/client';
import { API_LOCALES, fromApiLocale, toApiLocale } from './user.mapper';

describe('idiomas de la cuenta', () => {
  it.each(API_LOCALES)('%s va y vuelve sin perderse', (locale) => {
    expect(toApiLocale(fromApiLocale(locale))).toBe(locale);
  });

  it('cubre todos los valores del enum de la base', () => {
    expect(Object.values(Locale).map(toApiLocale).sort()).toEqual([...API_LOCALES].sort());
  });
});
