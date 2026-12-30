import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma, Role } from '../../generated/prisma/client';
import { SecurityEvents } from '../../common/security/security-events.service';
import type { RequestMeta } from '../../common/utils/request-meta';
import { PrismaService } from '../../prisma/prisma.service';
import { AvatarService } from '../users/avatar.service';
import { userInclude, type UserWithAvatar } from '../users/user.mapper';
import { accountBlocked, AuthService, type AuthSession } from './auth.service';
import type { GoogleAuthDto } from './dto/google.dto';
import { GoogleTokenVerifier, type GoogleIdentity } from './google-token.verifier';
import { newAccountData } from './new-account';

const NAME_MAX = 120;

/** Acceso y registro con Google. Todo lo que se sabe de la persona sale del token verificado, nunca del navegador. */
@Injectable()
export class GoogleAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly google: GoogleTokenVerifier,
    private readonly auth: AuthService,
    private readonly avatars: AvatarService,
    private readonly security: SecurityEvents,
  ) {}

  async authenticate(dto: GoogleAuthDto, meta: RequestMeta): Promise<{ session: AuthSession; created: boolean }> {
    const identity = await this.google.verify(dto.credential);
    if (!identity.emailVerified) {
      throw new UnauthorizedException({ code: 'GOOGLE_EMAIL_UNVERIFIED', message: 'Google no ha confirmado el correo de esa cuenta.' });
    }
    const existing = await this.signInExisting(identity, meta);
    if (existing) return { session: existing, created: false };

    const { intent, acceptedTermsVersion } = dto;
    if (!intent || !acceptedTermsVersion) {
      throw new ConflictException({
        code: 'GOOGLE_SIGNUP_REQUIRED',
        message: 'No hay ninguna cuenta con ese correo: complete el registro.',
        email: identity.email,
        name: identity.name,
        picture: identity.picture,
      });
    }

    let user: UserWithAvatar;
    try {
      user = await this.prisma.user.create({
        data: {
          ...newAccountData({ ...dto, intent, name: dto.name ?? accountName(identity), email: identity.email }),
          passwordHash: null,
          googleSub: identity.sub,
          emailVerifiedAt: new Date(),
        },
        include: userInclude,
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      // Doble clic: la otra petición acaba de crear la cuenta.
      const session = await this.signInExisting(identity, meta);
      if (!session) throw error;
      return { session, created: false };
    }
    return { session: await this.start(user, identity, meta, true), created: true };
  }

  private async signInExisting(identity: GoogleIdentity, meta: RequestMeta): Promise<AuthSession | null> {
    const linked = await this.prisma.user.findUnique({ where: { googleSub: identity.sub }, include: userInclude });
    const user = linked ?? (await this.prisma.user.findUnique({ where: { email: identity.email }, include: userInclude }));
    if (!user) return null;

    if (user.role === Role.ADMIN) {
      throw new ForbiddenException({ code: 'GOOGLE_ADMIN_NOT_ALLOWED', message: 'Una cuenta de administración entra con su contraseña.' });
    }
    if (user.blockedAt) {
      this.security.record('login_while_blocked', { userId: user.id, ip: meta.ip });
      throw accountBlocked();
    }
    if (linked) return this.start(linked, identity, meta, false);
    return this.start(await this.link(user, identity, meta), identity, meta, true);
  }

  /**
   * Vincula una cuenta existente. Si nadie había confirmado su correo, pudo crearla otra persona para esperar a
   * su dueño: se anulan la contraseña, las sesiones, los enlaces y los avisos de quien la creó.
   */
  private async link(user: UserWithAvatar, identity: GoogleIdentity, meta: RequestMeta): Promise<UserWithAvatar> {
    const now = new Date();
    const linked = await this.prisma.$transaction(async (tx) => {
      // Reclamo atómico, con el estado del correo leído dentro de la transacción.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
      const current = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { googleSub: true, emailVerifiedAt: true } });
      if (current.googleSub === identity.sub) return { changed: false, reset: false };
      if (current.googleSub) {
        throw new ConflictException({ code: 'GOOGLE_ACCOUNT_MISMATCH', message: 'Esa cuenta ya está vinculada a otra cuenta de Google.' });
      }
      const reset = current.emailVerifiedAt === null;
      await tx.user.update({
        where: { id: user.id },
        data: {
          googleSub: identity.sub,
          ...(reset ? { emailVerifiedAt: now, passwordHash: null, tokenVersion: { increment: 1 }, failedLoginCount: 0, lockedUntil: null } : {}),
        },
      });
      if (reset) {
        await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
        await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
        await tx.pushSubscription.deleteMany({ where: { userId: user.id } });
      }
      return { changed: true, reset };
    });
    if (linked.changed) {
      this.security.record('google_linked', { userId: user.id, ip: meta.ip, detail: linked.reset ? 'unverified_password_removed' : undefined });
    }
    return this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, include: userInclude });
  }

  private async start(user: UserWithAvatar, identity: GoogleIdentity, meta: RequestMeta, first: boolean): Promise<AuthSession> {
    // Solo la primera vez: si después quita su foto, no debe volver a aparecer.
    if (first && !user.avatar) {
      await this.avatars.importFromGoogle(user.id, identity.picture);
      user = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, include: userInclude });
    }
    this.security.record('login_success', { userId: user.id, ip: meta.ip, detail: 'google' });
    return this.auth.createSession(user, meta);
  }
}

/** Google puede no dar un nombre, o dar uno de una letra; la cuenta exige al menos dos. */
function accountName({ name, email }: GoogleIdentity): string {
  const chosen = name && name.length >= 2 ? name : email;
  return chosen.slice(0, NAME_MAX).trim();
}
