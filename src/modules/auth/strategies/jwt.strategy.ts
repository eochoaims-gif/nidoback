import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import type { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { EnvironmentVariables } from '../../../config/env.validation';
import type { AccessTokenPayload, AuthenticatedUser } from '../../../common/types/authenticated-user';
import { SecurityEvents } from '../../../common/security/security-events.service';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * Valida el access token y, además, lo contrasta con la BD en cada petición:
 * - si la cuenta ya no existe o cambió su contraseña (`tokenVersion`), el token queda revocado al instante;
 * - el rol y el correo se toman de la BD, así un cambio de rol se aplica sin esperar a que caduque el token.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly prisma: PrismaService,
    private readonly security: SecurityEvents,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get('JWT_ACCESS_SECRET', { infer: true }),
      issuer: config.get('JWT_ISSUER', { infer: true }),
      audience: config.get('JWT_AUDIENCE', { infer: true }),
      algorithms: ['HS256'],
      passReqToCallback: true,
    });
  }

  async validate(request: Request, payload: AccessTokenPayload): Promise<AuthenticatedUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, tokenVersion: true, blockedAt: true },
    });
    if (!user || user.tokenVersion !== payload.ver || user.blockedAt) {
      this.security.record('session_revoked_token', { userId: payload.sub, ip: request.ip, path: request.path });
      throw new UnauthorizedException({ code: 'SESSION_REVOKED', message: 'La sesión ya no es válida. Inicie sesión de nuevo.' });
    }
    return { id: user.id, email: user.email, role: user.role };
  }
}
