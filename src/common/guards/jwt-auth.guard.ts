import { ExecutionContext, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

/** Guard global: toda ruta exige access token salvo las marcadas con @Public(). */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  override canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    return super.canActivate(context);
  }

  override handleRequest<TUser>(error: unknown, user: TUser): TUser {
    // Errores propios de la validación (p. ej. SESSION_REVOKED) se conservan; el resto se generaliza.
    if (error instanceof HttpException) throw error;
    if (error || !user) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Se requiere un access token válido.' });
    }
    return user;
  }
}
