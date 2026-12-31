import { API_LOCALES } from '../../users/user.mapper';
import { passwordChangedEmail, passwordResetEmail } from './password-emails';

describe('correos de contraseña', () => {
  it.each(API_LOCALES)('incluye enlace, caducidad y nombre en %s', (locale) => {
    const mail = passwordResetEmail('a@nido.ch', locale, { name: 'Ana', url: 'https://nido.ch/x#token=abc', ttlMinutes: 30 });
    expect(mail.to).toBe('a@nido.ch');
    expect(mail.subject).toBeTruthy();
    expect(mail.text).toContain('https://nido.ch/x#token=abc');
    expect(mail.text).toContain('30');
    expect(mail.text).toContain('Ana');
    expect(passwordChangedEmail('a@nido.ch', locale, 'Ana').text).toContain('Ana');
  });

  it('usa francés formal (vous) para fr', () => {
    const reset = passwordResetEmail('a@nido.ch', 'fr', { name: 'Ana', url: 'u', ttlMinutes: 30 });
    expect(reset.subject).toBe('Réinitialisez votre mot de passe Nido');
    expect(reset.text).toMatch(/votre compte/);
    expect(reset.text).not.toMatch(/\btu\b|\bton\b|\bta\b/);
    expect(passwordChangedEmail('a@nido.ch', 'fr', 'Ana').subject).toBe('Votre mot de passe Nido a été modifié');
  });

  it('usa italiano formal (Lei) para it', () => {
    const reset = passwordResetEmail('a@nido.ch', 'it', { name: 'Ana', url: 'u', ttlMinutes: 30 });
    expect(reset.subject).toBe('Reimposti la sua password Nido');
    expect(reset.text).not.toMatch(/\b(tu|tuo|tua|tuoi|tue)\b/i);
    expect(passwordChangedEmail('a@nido.ch', 'it', 'Ana').subject).toBe('La sua password Nido è stata modificata');
  });
});
