import { BadRequestException } from '@nestjs/common';
import { assertAcceptablePassword, passwordIssues } from './password-policy';

describe('password-policy', () => {
  const context = { email: 'maja.keller@example.com', name: 'Maja Keller' };

  it.each(['Correcto-Caballo-Bateria', 'v9#Lq2!mZx', 'hogar en Lausana 2026'])('acepta %s', (password) => {
    expect(passwordIssues(password, context)).toEqual([]);
  });

  it.each([
    ['12345678', 'common'],
    ['Password123', 'common'],
    ['aaaaaaaa', 'trivial'],
    ['abcdefgh', 'trivial'],
    ['87654321', 'common'],
    ['maja.keller@example.com', 'personal'],
    ['soy-maja-keller', 'personal'],
    ['Keller2026!', 'personal'],
  ])('rechaza %s (%s)', (password, reason) => {
    expect(passwordIssues(password, context)).toContain(reason);
  });

  it('lanza 400 WEAK_PASSWORD con los motivos', () => {
    try {
      assertAcceptablePassword('password', context);
      fail('debía lanzar');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'WEAK_PASSWORD', reasons: ['common'] });
    }
  });
});
