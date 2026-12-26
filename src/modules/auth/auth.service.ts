import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { AdvertiserKind, EmailKind, Prisma, RegisterIntent, Role, VerificationStatus, type User } from '../../generated/prisma/client';
import type { RequestMeta } from '../../common/utils/request-meta';
import { PrismaService } from '../../prisma/prisma.service';
import { fromApiLocale, toUserDto } from '../users/user.mapper';
import type { AuthResponseDto, LoginDto, RegisterDto, RegisterProfile } from './dto/auth.dto';
import { MailQueue } from '../mail/mail-queue.service';
import { PasswordHasher } from './password-hasher.service';
import { assertAcceptablePassword } from '../../common/security/password-policy';
import { SecurityEvents } from '../../common/security/security-events.service';
import { TokenService, type IssuedRefreshToken } from './token.service';

export interface AuthSession {
  body: AuthResponseDto;
  refresh: IssuedRefreshToken;
}

const PROFILE_TO_KIND: Record<RegisterProfile, AdvertiserKind> = {
  particular: AdvertiserKind.owner,
  representante: AdvertiserKind.representative,
  inmobiliaria: AdvertiserKind.agency,
};

/** Fallos seguidos antes de bloquear la cuenta y duración del bloqueo (OWASP ASVS 2.2.1). */
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_MS = 15 * 60_000;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly security: SecurityEvents,
    private readonly mail: MailQueue,
  ) {}

  async register(dto: RegisterDto, meta: RequestMeta): Promise<AuthSession> {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email }, select: { id: true } });
    if (existing) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'Ya existe una cuenta con ese correo.' });

    assertAcceptablePassword(dto.password, { email: dto.email, name: dto.name });
    const publishes = dto.intent !== RegisterIntent.buscar;
    const passwordHash = await this.hasher.hash(dto.password);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        name: dto.name,
        passwordHash,
        intent: dto.intent,
        role: publishes ? Role.ADVERTISER : Role.USER,
        region: dto.region ?? '',
        language: fromApiLocale(dto.language ?? 'es'),
        phone: dto.phone ?? null,
        termsAcceptances: dto.acceptedTermsVersion ? { create: { version: dto.acceptedTermsVersion } } : undefined,
        // Equivale a `seedAdvertiserDemo`: preselecciona el tipo sin verificar identidad.
        advertiser: publishes && dto.profile
          ? {
              create: {
                kind: PROFILE_TO_KIND[dto.profile],
                legalName: dto.name,
                representativeName: dto.name,
                contactEmail: dto.email,
                verificationStatus: VerificationStatus.draft,
              },
            }
          : undefined,
      },
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'Ya existe una cuenta con ese correo.' });
      }
      throw error;
    });

    // La cuenta ya existe: si no se pudiera encolar, el usuario puede pedir el correo de nuevo.
    await this.mail.enqueue(this.prisma, [{ userId: user.id, kind: EmailKind.email_verification }]).catch(() => 0);
    this.mail.dispatch();
    return this.createSession(user, meta);
  }

  /**
   * Inicio de sesión con bloqueo por cuenta: tras LOGIN_MAX_FAILURES fallos seguidos la cuenta se bloquea
   * LOGIN_LOCK_MS (complementa el límite por IP frente a ataques distribuidos). Durante el bloqueo la
   * respuesta es idéntica a la de una contraseña incorrecta, para no revelar qué cuentas existen.
   */
  async login(dto: LoginDto, meta: RequestMeta): Promise<AuthSession> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    const locked = Boolean(user?.lockedUntil && user.lockedUntil.getTime() > Date.now());
    // Se verifica siempre (con un hash ficticio si no existe o está bloqueada): mismo tiempo de respuesta.
    const valid = await this.hasher.verify(locked ? null : (user?.passwordHash ?? null), dto.password);

    if (!user || locked || !valid) {
      if (user && locked) this.security.record('login_while_locked', { userId: user.id, ip: meta.ip });
      else if (user) await this.registerFailedLogin(user.id, meta);
      else this.security.record('login_failed', { email: dto.email, ip: meta.ip, detail: 'unknown_account' });
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos.' });
    }

    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    }
    // Solo con la contraseña correcta se informa del bloqueo (no revela qué cuentas existen).
    if (user.blockedAt) {
      this.security.record('login_while_blocked', { userId: user.id, ip: meta.ip });
      throw accountBlocked();
    }
    if (user.role === Role.ADMIN) this.security.record('admin_login', { userId: user.id, ip: meta.ip });
    return this.createSession(user, meta);
  }

  private async registerFailedLogin(userId: string, meta: RequestMeta): Promise<void> {
    const { failedLoginCount } = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    this.security.record('login_failed', { userId, ip: meta.ip, detail: `attempt_${failedLoginCount}` });
    if (failedLoginCount >= LOGIN_MAX_FAILURES) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOGIN_LOCK_MS) },
      });
      this.security.record('account_locked', { userId, ip: meta.ip, detail: `${LOGIN_LOCK_MS / 60_000}min` });
    }
  }

  async refresh(refreshToken: string | undefined, meta: RequestMeta): Promise<AuthSession> {
    if (!refreshToken) {
      throw new UnauthorizedException({ code: 'INVALID_REFRESH_TOKEN', message: 'La sesión no es válida o ha expirado.' });
    }
    const { userId, refresh } = await this.tokens.rotateRefreshToken(refreshToken, meta);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      await this.tokens.revokeAllForUser(userId);
      throw new UnauthorizedException({ code: 'INVALID_REFRESH_TOKEN', message: 'La sesión no es válida o ha expirado.' });
    }
    if (user.blockedAt) {
      await this.tokens.revokeAllForUser(userId);
      throw accountBlocked();
    }
    // El access token se firma con el rol actual: refrescar aplica cambios de rol al instante.
    return { body: await this.buildBody(user), refresh };
  }

  /** Cambia la contraseña y cierra todas las sesiones abiertas (revoca los refresh tokens). */
  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.hasher.verify(user.passwordHash, currentPassword))) {
      this.security.record('password_change_failed', { userId });
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'La contraseña actual no es correcta.' });
    }
    assertAcceptablePassword(newPassword, { email: user.email, name: user.name, admin: user.role === Role.ADMIN });
    // `tokenVersion` revoca al instante los access tokens ya emitidos (también el de esta sesión).
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await this.hasher.hash(newPassword), tokenVersion: { increment: 1 } },
    });
    this.security.record('password_changed', { userId });
    await this.tokens.revokeAllForUser(userId);
    // Un enlace de recuperación pedido antes ya no debe servir.
    await this.prisma.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken) await this.tokens.revokeByToken(refreshToken);
  }

  private async createSession(user: User, meta: RequestMeta): Promise<AuthSession> {
    const refresh = await this.tokens.issueRefreshToken(user.id, meta);
    return { body: await this.buildBody(user), refresh };
  }

  private async buildBody(user: User): Promise<AuthResponseDto> {
    const accessToken = await this.tokens.signAccessToken(user);
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: this.tokens.accessTokenExpiresIn(accessToken),
      user: toUserDto(user),
    };
  }
}

function accountBlocked(): ForbiddenException {
  return new ForbiddenException({ code: 'ACCOUNT_BLOCKED', message: 'Esta cuenta está bloqueada. Contacte con el soporte.' });
}
