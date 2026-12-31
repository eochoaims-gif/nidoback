import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { createHash, randomBytes } from 'node:crypto';
import { SecurityEvents } from '../../common/security/security-events.service';
import { webUrl } from '../../common/utils/web-url';
import type { EnvironmentVariables } from '../../config/env.validation';
import { type AccountDeletionToken, Role, type User } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { Mailer, sendWithRetry } from '../mail/mailer';
import { accountDeletionEmail } from '../mail/templates/account-emails';
import { toApiLocale } from '../users/user.mapper';
import { AccountService } from './account.service';

const TOKEN_BYTES = 32;
export const DELETION_TTL_MINUTES = 60;
const RESEND_COOLDOWN_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
const MAX_PER_DAY = 5;

export const hashDeletionToken = (token: string): string => createHash('sha256').update(token).digest('hex');

type TokenOwner = Pick<User, 'id' | 'email' | 'role' | 'blockedAt' | 'tokenVersion'>;

/**
 * Eliminar la cuenta con un enlace enviado a su correo: alternativa a la contraseña y a Google.
 *
 * - Abrir el enlace no borra nada: los filtros de correo los abren solos. Lo borra `confirm`, desde un botón.
 * - Un solo uso, con caducidad, y solo vale el último. Se guarda el hash, nunca el token.
 * - Deja de valer si se cierran las sesiones de la cuenta (cambio de contraseña, bloqueo): `tokenVersion`.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountService,
    private readonly mailer: Mailer,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly security: SecurityEvents,
  ) {}

  /** Envía el enlace. No espera al proveedor: si falla, se puede pedir otro al minuto. */
  async request(userId: string): Promise<void> {
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    const user = await this.prisma.$transaction(async (tx) => {
      // Bloqueo: dos pulsaciones a la vez no deben enviar dos correos.
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const owner = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (owner.role === Role.ADMIN) throw adminAccount();
      if (!this.mailer.enabled) throw new ConflictException({ code: 'EMAIL_DISABLED', message: 'El envío de correos aún no está disponible.' });

      const now = new Date();
      const recent = await tx.accountDeletionToken.findMany({ where: { userId, createdAt: { gt: new Date(now.getTime() - DAY_MS) } }, select: { createdAt: true } });
      if (recent.length >= MAX_PER_DAY || recent.some(({ createdAt }) => createdAt.getTime() > now.getTime() - RESEND_COOLDOWN_MS)) {
        throw new HttpException({ code: 'EMAIL_RECENTLY_SENT', message: 'Ya le enviamos un correo. Espere antes de pedir otro.' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      await tx.accountDeletionToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
      await tx.accountDeletionToken.create({
        data: { userId, tokenHash: hashDeletionToken(token), tokenVersion: owner.tokenVersion, createdAt: now, expiresAt: new Date(now.getTime() + DELETION_TTL_MINUTES * 60_000) },
      });
      return owner;
    });
    this.security.record('account_deletion_requested', { userId });

    const url = `${webUrl(this.config.get('PASSWORD_RESET_URL', { infer: true }), user.language, '/eliminar-cuenta')}#token=${token}`;
    const mail = accountDeletionEmail(toApiLocale(user.language), user.name, url, DELETION_TTL_MINUTES);
    void sendWithRetry(this.mailer, { to: user.email, ...mail })
      .catch((error: unknown) => this.logger.error('No se pudo enviar el enlace para eliminar la cuenta', String(error)));
  }

  /** Qué cuenta borraría el enlace. No lo gasta. */
  async check(token: string): Promise<{ email: string }> {
    const { user } = await this.findValid(token);
    return { email: user.email };
  }

  async confirm(token: string): Promise<void> {
    const { id, user } = await this.findValid(token);
    if (user.role === Role.ADMIN) throw adminAccount();
    // Reclamo atómico: dos peticiones simultáneas con el mismo enlace no pueden usarlo ambas.
    const { count } = await this.prisma.accountDeletionToken.updateMany({ where: { id, usedAt: null }, data: { usedAt: new Date() } });
    if (!count) throw invalidToken();
    await this.accounts.deleteByEmailLink(user.id);
  }

  private async findValid(token: string): Promise<AccountDeletionToken & { user: TokenOwner }> {
    const record = await this.prisma.accountDeletionToken.findUnique({
      where: { tokenHash: hashDeletionToken(token) },
      include: { user: { select: { id: true, email: true, role: true, blockedAt: true, tokenVersion: true } } },
    });
    const valid = record && !record.usedAt && record.expiresAt > new Date() && !record.user.blockedAt
      // Quien pasó a ser administrador recibe su propio error, no «enlace caducado».
      && (record.tokenVersion === record.user.tokenVersion || record.user.role === Role.ADMIN);
    if (!valid) {
      this.security.record('account_deletion_failed', { userId: record?.userId, detail: record ? 'link_not_valid' : 'link_unknown' });
      throw invalidToken();
    }
    return record;
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM, { name: 'account-deletion-cleanup', timeZone: 'Europe/Zurich' })
  async purgeExpired(): Promise<void> {
    // Un día de margen: los recientes cuentan para el máximo diario.
    const { count } = await this.prisma.accountDeletionToken.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - DAY_MS) } } });
    if (count) this.logger.log(`Enlaces de eliminación purgados: ${count}`);
  }
}

const invalidToken = () => new BadRequestException({ code: 'INVALID_DELETION_TOKEN', message: 'El enlace no es válido o ha caducado. Solicite uno nuevo.' });
const adminAccount = () => new ForbiddenException({ code: 'ADMIN_ACCOUNT', message: 'Una cuenta de administrador no puede eliminarse desde aquí.' });
