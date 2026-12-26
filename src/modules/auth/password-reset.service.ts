import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { createHash, randomBytes } from 'node:crypto';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { RequestMeta } from '../../common/utils/request-meta';
import { Role } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { Mailer, sendWithRetry } from '../mail/mailer';
import { passwordChangedEmail, passwordResetEmail } from '../mail/templates/password-emails';
import { toApiLocale } from '../users/user.mapper';
import { PasswordHasher, PENDING_PASSWORD_HASH } from './password-hasher.service';
import { assertAcceptablePassword } from '../../common/security/password-policy';
import { SecurityEvents } from '../../common/security/security-events.service';

/** 256 bits de entropía: imposible de adivinar dentro de su vida útil. */
const RESET_TOKEN_BYTES = 32;
/** No se emite más de un enlace por cuenta en este intervalo (evita inundar el buzón). */
const RESEND_COOLDOWN_MS = 60_000;
/** Los tokens usados o caducados se borran pasado este margen. */
const RETENTION_MS = 24 * 60 * 60 * 1000;

const INVALID_TOKEN = { code: 'INVALID_RESET_TOKEN', message: 'El enlace no es válido o ha caducado. Solicite uno nuevo.' };

export const hashResetToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * Recuperación de contraseña con enlace de un solo uso.
 *
 * - La solicitud responde siempre igual y trabaja en segundo plano: no revela si un correo existe.
 * - En BD solo se guarda el hash SHA-256 del token; caduca y se invalida al usarse o al pedir otro.
 * - Al restablecer se revocan todas las sesiones y se avisa al titular por correo.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
    private readonly mailer: Mailer,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly security: SecurityEvents,
  ) {}

  /** No espera al envío: el tiempo de respuesta es el mismo exista o no la cuenta. */
  requestReset(email: string, meta: RequestMeta): void {
    void this.issue(email, meta).catch((error: unknown) => {
      this.logger.error('No se pudo emitir el enlace de recuperación', error instanceof Error ? error.stack : String(error));
    });
  }

  /** Devuelve el token emitido (o null si no se emitió). Público solo para pruebas. */
  async issue(email: string, meta: RequestMeta): Promise<string | null> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    // Una invitación pendiente solo la renueva un administrador: pedir un enlace aquí no debe anularla.
    if (!user || user.passwordHash === PENDING_PASSWORD_HASH) return null;

    const now = new Date();
    const recent = await this.prisma.passwordResetToken.count({
      where: { userId: user.id, createdAt: { gt: new Date(now.getTime() - RESEND_COOLDOWN_MS) } },
    });
    if (recent > 0) return null;
    this.security.record('password_reset_requested', { userId: user.id, ip: meta.ip });

    const ttlMinutes = this.config.get('PASSWORD_RESET_TTL_MINUTES', { infer: true });
    const { token } = await this.createToken(user.id, ttlMinutes, now, { emailed: true, ip: meta.ip });
    const locale = toApiLocale(user.language);
    await sendWithRetry(this.mailer, passwordResetEmail(user.email, locale, { name: user.name, url: this.buildUrl(locale, token), ttlMinutes }));
    return token;
  }

  /** Enlace para elegir contraseña sin enviarlo por correo (invitación de un administrador). Anula los anteriores. */
  async createLink(userId: string, ttlMinutes: number): Promise<{ url: string; expiresAt: Date }> {
    const { language } = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { language: true } });
    const { token, expiresAt } = await this.createToken(userId, ttlMinutes, new Date(), { emailed: false });
    return { url: this.buildUrl(toApiLocale(language), token), expiresAt };
  }

  private async createToken(userId: string, ttlMinutes: number, now: Date, origin: { emailed: boolean; ip?: string | null }): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(RESET_TOKEN_BYTES).toString('base64url');
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);
    await this.prisma.$transaction([
      // Solo vale el último enlace emitido.
      this.prisma.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } }),
      this.prisma.passwordResetToken.create({ data: { userId, tokenHash: hashResetToken(token), expiresAt, requestedIp: origin.ip?.slice(0, 64) ?? null, emailed: origin.emailed } }),
    ]);
    return { token, expiresAt };
  }

  async reset(token: string, newPassword: string): Promise<void> {
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashResetToken(token) },
      include: { user: true },
    });
    const now = new Date();
    if (!record || record.usedAt || record.expiresAt <= now) {
      this.security.record('password_reset_invalid_token', { userId: record?.userId, detail: record ? 'used_or_expired' : 'unknown' });
      throw new BadRequestException(INVALID_TOKEN);
    }
    assertAcceptablePassword(newPassword, {
      email: record.user.email, name: record.user.name, admin: record.user.role === Role.ADMIN,
    });

    const passwordHash = await this.hasher.hash(newPassword);
    const applied = await this.prisma.$transaction(async (tx) => {
      // Reclamo atómico: dos peticiones simultáneas con el mismo token no pueden usarlo ambas.
      const claim = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claim.count !== 1) return false;
      // Nueva contraseña, access tokens revocados (`tokenVersion`) y bloqueo por intentos levantado.
      await tx.user.update({
        where: { id: record.userId },
        data: {
          passwordHash, tokenVersion: { increment: 1 }, failedLoginCount: 0, lockedUntil: null,
          ...(record.emailed && !record.user.emailVerifiedAt ? { emailVerifiedAt: now } : {}),
        },
      });
      await tx.passwordResetToken.updateMany({ where: { userId: record.userId, usedAt: null }, data: { usedAt: now } });
      await tx.refreshToken.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: now } });
      return true;
    });
    if (!applied) throw new BadRequestException(INVALID_TOKEN);

    const { user } = record;
    this.security.record('password_reset_completed', { userId: user.id });
    void sendWithRetry(this.mailer, passwordChangedEmail(user.email, toApiLocale(user.language), user.name))
      .catch((error: unknown) => this.logger.error('No se pudo enviar el aviso de cambio de contraseña', String(error)));
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM, { name: 'password-reset-cleanup', timeZone: 'Europe/Zurich' })
  async purgeExpired(): Promise<void> {
    const cutoff = new Date(Date.now() - RETENTION_MS);
    const { count } = await this.prisma.passwordResetToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: cutoff } }, { usedAt: { lt: cutoff } }] },
    });
    if (count) this.logger.log(`Enlaces de recuperación purgados: ${count}`);
  }

  private buildUrl(locale: string, token: string): string {
    const base = this.config.get('PASSWORD_RESET_URL', { infer: true }).replace('{locale}', encodeURIComponent(locale));
    return `${base}#token=${token}`;
  }
}
