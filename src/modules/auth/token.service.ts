import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { User } from '../../generated/prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AccessTokenPayload } from '../../common/types/authenticated-user';
import type { RequestMeta } from '../../common/utils/request-meta';
import { PrismaService } from '../../prisma/prisma.service';
import { SecurityEvents } from '../../common/security/security-events.service';

export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

const REFRESH_TOKEN_BYTES = 48;
const EXPIRED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Emisión de tokens.
 * - Access token: JWT HS256 de vida corta, enviado como `Authorization: Bearer`.
 * - Refresh token: valor aleatorio opaco (no JWT) en cookie HttpOnly. En BD solo se guarda su hash.
 *   Cada uso lo rota; reutilizar uno ya rotado revoca toda la familia (detección de robo).
 */
@Injectable()
export class TokenService {
  private readonly refreshTtlMs: number;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly security: SecurityEvents,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.refreshTtlMs = config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true }) * 24 * 60 * 60 * 1000;
  }

  signAccessToken(user: Pick<User, 'id' | 'email' | 'role' | 'tokenVersion'>): Promise<string> {
    const payload: AccessTokenPayload = { sub: user.id, email: user.email, role: user.role, ver: user.tokenVersion };
    return this.jwt.signAsync(payload);
  }

  /** Segundos de validez del access token (para que el cliente programe el refresco). */
  accessTokenExpiresIn(token: string): number {
    const decoded = this.jwt.decode<{ exp: number; iat: number }>(token);
    return decoded.exp - decoded.iat;
  }

  async issueRefreshToken(userId: string, meta: RequestMeta, familyId: string = randomUUID()): Promise<IssuedRefreshToken> {
    const token = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
    const expiresAt = new Date(Date.now() + this.refreshTtlMs);
    await this.prisma.refreshToken.create({
      data: { userId, familyId, tokenHash: this.hash(token), expiresAt, userAgent: meta.userAgent, ip: meta.ip },
    });
    return { token, expiresAt };
  }

  /** Rota el token: lo invalida de forma atómica y emite otro de la misma familia. */
  async rotateRefreshToken(token: string, meta: RequestMeta): Promise<{ userId: string; refresh: IssuedRefreshToken }> {
    const current = await this.prisma.refreshToken.findUnique({ where: { tokenHash: this.hash(token) } });
    if (!current) throw this.invalid();

    if (current.revokedAt) {
      // Reutilización de un token ya rotado: posible robo. Se revoca toda la sesión.
      this.security.record('refresh_token_reuse', { userId: current.userId, ip: meta.ip });
      await this.revokeFamily(current.familyId);
      throw this.invalid();
    }
    if (current.expiresAt.getTime() <= Date.now()) throw this.invalid();

    const claimed = await this.prisma.refreshToken.updateMany({
      where: { id: current.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count === 0) {
      await this.revokeFamily(current.familyId);
      throw this.invalid();
    }

    const refresh = await this.issueRefreshToken(current.userId, meta, current.familyId);
    const next = await this.prisma.refreshToken.findUniqueOrThrow({ where: { tokenHash: this.hash(refresh.token) } });
    await this.prisma.refreshToken.update({ where: { id: current.id }, data: { replacedById: next.id } });
    return { userId: current.userId, refresh };
  }

  async revokeByToken(token: string): Promise<void> {
    const current = await this.prisma.refreshToken.findUnique({ where: { tokenHash: this.hash(token) } });
    if (current) await this.revokeFamily(current.familyId);
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** Las sesiones caducadas guardan IP y navegador: no se conservan más de lo necesario (nLPD). */
  @Cron(CronExpression.EVERY_DAY_AT_4AM, { name: 'refresh-token-cleanup', timeZone: 'Europe/Zurich' })
  async purgeExpired(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - EXPIRED_RETENTION_MS);
    return (await this.prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: cutoff } } })).count;
  }

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private invalid(): UnauthorizedException {
    return new UnauthorizedException({ code: 'INVALID_REFRESH_TOKEN', message: 'La sesión no es válida o ha expirado.' });
  }
}
