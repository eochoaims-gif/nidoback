import { RegisterIntent, Role, type PrismaClient } from '../../generated/prisma/client';
import { passwordIssues } from '../../common/security/password-policy';
import type { PasswordHasher } from '../auth/password-hasher.service';

/** Más exigente que para el resto de cuentas (8): un administrador modera, verifica y edita planes. */
export const ADMIN_PASSWORD_MIN_LENGTH = 12;
export const ADMIN_PASSWORD_MAX_LENGTH = 128;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AdminAccountErrorReason = 'invalid_email' | 'invalid_name' | 'password_required' | 'weak_password' | 'user_exists';

export class AdminAccountError extends Error {
  constructor(
    readonly reason: AdminAccountErrorReason,
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
  }
}

export interface CreateAdminInput {
  email: string;
  name: string;
  /** Obligatoria para crear una cuenta nueva; se ignora al promover una existente. */
  password?: string;
  /** Convierte en administrador una cuenta que ya existe (sin tocar su contraseña). */
  promote?: boolean;
}

export type CreateAdminOutcome = 'created' | 'promoted' | 'already_admin';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Motivos por los que una contraseña no vale para un administrador (vacío = válida). */
export function adminPasswordIssues(password: string, context: { email: string; name: string }): string[] {
  const issues: string[] = [];
  if (password.length < ADMIN_PASSWORD_MIN_LENGTH) issues.push('too_short');
  if (password.length > ADMIN_PASSWORD_MAX_LENGTH) issues.push('too_long');
  return [...issues, ...passwordIssues(password, context)];
}

/**
 * Crea (o promueve) un administrador. Lo usa `pnpm admin:create`; no hay ninguna ruta HTTP que lo haga.
 * - Cuenta nueva: valida correo, nombre y contraseña (política + mínimo de 12) y la guarda con Argon2id.
 * - Cuenta existente que no es admin: solo con `promote`; sube `tokenVersion` para cerrar sus sesiones abiertas.
 * - Ya es admin: no cambia nada (idempotente).
 */
export async function createAdminAccount(
  prisma: Pick<PrismaClient, 'user'>,
  hasher: Pick<PasswordHasher, 'hash'>,
  input: CreateAdminInput,
): Promise<{ outcome: CreateAdminOutcome; userId: string; email: string }> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim();
  if (!EMAIL_PATTERN.test(email) || email.length > 254) throw new AdminAccountError('invalid_email', 'Correo no válido.');

  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  if (existing?.role === Role.ADMIN) return { outcome: 'already_admin', userId: existing.id, email };
  if (existing) {
    if (!input.promote) {
      throw new AdminAccountError('user_exists', 'Ya existe una cuenta con ese correo. Use --promote para convertirla en administradora.');
    }
    await prisma.user.update({ where: { id: existing.id }, data: { role: Role.ADMIN, tokenVersion: { increment: 1 } } });
    return { outcome: 'promoted', userId: existing.id, email };
  }

  if (name.length < 2 || name.length > 120) throw new AdminAccountError('invalid_name', 'El nombre debe tener entre 2 y 120 caracteres.');
  if (!input.password) throw new AdminAccountError('password_required', 'Falta la contraseña.');
  const issues = adminPasswordIssues(input.password, { email, name });
  if (issues.length) throw new AdminAccountError('weak_password', 'La contraseña no cumple la política.', issues);

  const user = await prisma.user.create({
    data: { email, name, passwordHash: await hasher.hash(input.password), role: Role.ADMIN, intent: RegisterIntent.buscar },
    select: { id: true },
  });
  return { outcome: 'created', userId: user.id, email };
}
