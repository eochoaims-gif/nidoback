import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { webUrl } from '../../common/utils/web-url';
import type { EnvironmentVariables } from '../../config/env.validation';
import { EmailKind, type User } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { type MailContext, MailQueue } from '../mail/mail-queue.service';
import { verificationEmail } from '../mail/templates/account-emails';
import type { MailContent } from '../mail/templates/layout';
import { toApiLocale } from '../users/user.mapper';
import type { EmailCategory, EmailSettingsDto, UpdateEmailPreferencesDto } from './dto/email.dto';
import { EMAIL_CATEGORIES } from './dto/email.dto';

/** Distinta de la de los access tokens: un enlace de verificación no sirve como sesión, ni al revés. */
const TOKEN_AUDIENCE = 'nido-email-verification';
const TOKEN_TTL = '24h';
const RESEND_COOLDOWN_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
const MAX_PER_DAY = 5;

/**
 * Verificación del correo de la cuenta. El enlace lleva un token firmado (no se guarda en la base) atado a la cuenta y a
 * la dirección. Abrirlo dos veces no es un error.
 */
@Injectable()
export class EmailVerificationService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly queue: MailQueue,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  onModuleInit(): void {
    this.queue.register(EmailKind.email_verification, (context) => this.render(context));
  }

  async settings(userId: string): Promise<EmailSettingsDto> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, emailVerifiedAt: true, emailOptOut: true } });
    const preferences = Object.fromEntries(EMAIL_CATEGORIES.map((category) => [category, !user.emailOptOut.includes(category)]));
    return { address: user.email, verified: user.emailVerifiedAt !== null, sendingEnabled: this.queue.enabled, preferences: preferences as Record<EmailCategory, boolean> };
  }

  async updatePreferences(userId: string, dto: UpdateEmailPreferencesDto): Promise<EmailSettingsDto> {
    const { preferences } = await this.settings(userId);
    const next = { ...preferences, ...Object.fromEntries(Object.entries(dto).filter(([, value]) => value !== undefined)) };
    await this.prisma.user.update({ where: { id: userId }, data: { emailOptOut: EMAIL_CATEGORIES.filter((category) => !next[category]) } });
    return this.settings(userId);
  }

  /** Vuelve a enviar el enlace, con límites por cuenta para no inundar un buzón ajeno. */
  async resend(userId: string): Promise<void> {
    if (!this.queue.enabled) throw new ConflictException({ code: 'EMAIL_DISABLED', message: 'El envío de correos aún no está disponible.' });
    await this.prisma.$transaction(async (tx) => {
      // Bloqueo: dos pulsaciones a la vez no deben enviar dos correos.
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { emailVerifiedAt: true } });
      if (user.emailVerifiedAt) throw new ConflictException({ code: 'EMAIL_ALREADY_VERIFIED', message: 'El correo ya está verificado.' });
      const now = Date.now();
      const recent = await tx.emailJob.findMany({
        where: { userId, kind: EmailKind.email_verification, createdAt: { gt: new Date(now - DAY_MS) } }, select: { createdAt: true },
      });
      if (recent.length >= MAX_PER_DAY || recent.some(({ createdAt }) => createdAt.getTime() > now - RESEND_COOLDOWN_MS)) {
        throw new HttpException({ code: 'EMAIL_RECENTLY_SENT', message: 'Ya le enviamos un correo. Espere antes de pedir otro.' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      await this.queue.enqueue(tx, [{ userId, kind: EmailKind.email_verification }]);
    });
    this.queue.dispatch();
  }

  async verify(token: string): Promise<void> {
    const invalid = new BadRequestException({ code: 'INVALID_VERIFICATION_TOKEN', message: 'El enlace no es válido o ha caducado. Solicite uno nuevo.' });
    const payload = await this.jwt.verifyAsync<{ sub: string; email: string }>(token, { audience: TOKEN_AUDIENCE }).catch(() => { throw invalid; });
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { email: true } });
    if (!user || user.email !== payload.email) throw invalid;
    await this.prisma.user.updateMany({ where: { id: payload.sub, email: payload.email, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
  }

  private async render({ user }: MailContext): Promise<MailContent | null> {
    if (user.emailVerifiedAt || user.blockedAt) return null;
    const token = await this.sign(user);
    const url = `${webUrl(this.config.get('PASSWORD_RESET_URL', { infer: true }), user.language, '/confirmar-correo')}#token=${token}`;
    return verificationEmail(toApiLocale(user.language), user.name, url);
  }

  private sign(user: Pick<User, 'id' | 'email'>): Promise<string> {
    return this.jwt.signAsync({ sub: user.id, email: user.email }, { audience: TOKEN_AUDIENCE, expiresIn: TOKEN_TTL });
  }
}
