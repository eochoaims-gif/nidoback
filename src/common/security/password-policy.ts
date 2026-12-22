import { BadRequestException } from '@nestjs/common';

/**
 * Política de contraseñas (OWASP ASVS 2.1 / NIST 800-63B): longitud 8–128 (la validan los DTO),
 * sin reglas de composición, pero rechazando contraseñas muy comunes, triviales o que contienen
 * datos personales del propio usuario.
 */

/** Contraseñas más filtradas (en minúsculas). Lista corta y local: no se consulta ningún servicio externo. */
const COMMON_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', '12345678910', '87654321', '11111111', '00000000', '88888888',
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'contraseña',
  'contrasena', 'contrasena1', 'passwort', 'passwort1', 'kennwort', 'qwertyui', 'qwerty123', 'qwertyuiop',
  'azertyui', 'qwertzui', 'asdfghjk', 'asdfasdf', 'zxcvbnm1', '1q2w3e4r', '1qaz2wsx', 'iloveyou',
  'iloveyou1', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'whatever', 'trustno1',
  'welcome1', 'welcome123', 'letmein1', 'abc12345', 'abcd1234', 'admin123', 'administrator', 'changeme',
  'starwars', 'dragon12', 'monkey12', 'master12', 'shadow12', 'michael1', 'jennifer', 'computer',
  'internet', 'nido1234', 'nidonido', 'schweiz1', 'switzerland', 'zuerich1', 'zurich123', 'geneve123',
]);

export interface PasswordContext {
  email?: string;
  name?: string;
}

export type PasswordIssue = 'common' | 'trivial' | 'personal';

/** Más exigente que para el resto de cuentas (8): un administrador modera, verifica y edita planes. */
export const ADMIN_PASSWORD_MIN_LENGTH = 12;

/** Motivos por los que la contraseña no es aceptable (vacío si es válida). */
export function passwordIssues(password: string, context: PasswordContext = {}): PasswordIssue[] {
  const issues = new Set<PasswordIssue>();
  const lower = password.toLowerCase();

  if (COMMON_PASSWORDS.has(lower)) issues.add('common');
  if (/^(.)\1+$/.test(password) || isSequence(lower)) issues.add('trivial');

  const personal = [
    context.email?.toLowerCase(),
    context.email?.split('@')[0]?.toLowerCase(),
    ...(context.name ?? '').toLowerCase().split(/\s+/),
  ].filter((value): value is string => Boolean(value && value.length >= 4));
  if (personal.some((value) => lower.includes(value))) issues.add('personal');

  return [...issues];
}

/** Lanza 400 `WEAK_PASSWORD` con los motivos en `details.reasons`. */
export function assertAcceptablePassword(password: string, context: PasswordContext & { admin?: boolean } = {}): void {
  const reasons: string[] = passwordIssues(password, context);
  if (context.admin && password.length < ADMIN_PASSWORD_MIN_LENGTH) reasons.unshift('too_short');
  if (reasons.length) {
    throw new BadRequestException({
      code: 'WEAK_PASSWORD',
      message: 'La contraseña es demasiado fácil de adivinar. Elija otra.',
      reasons,
    });
  }
}

/** `abcdefgh`, `12345678`, `87654321`… */
function isSequence(value: string): boolean {
  if (value.length < 6) return false;
  const codes = [...value].map((char) => char.charCodeAt(0));
  const step = codes[1] - codes[0];
  return Math.abs(step) === 1 && codes.every((code, index) => index === 0 || code - codes[index - 1] === step);
}
