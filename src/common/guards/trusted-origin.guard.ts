import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { EnvironmentVariables, parseOrigins } from '../../config/env.validation';

/**
 * Defensa CSRF para las rutas que leen la cookie de refresco.
 * Los navegadores envían siempre `Origin` en peticiones POST: si viene, debe ser un origen permitido.
 * Se combina con la cookie `SameSite=Strict` y `HttpOnly`.
 */
@Injectable()
export class TrustedOriginGuard implements CanActivate {
  private readonly origins: Set<string>;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.origins = new Set(parseOrigins(config.get('CORS_ORIGINS', { infer: true })));
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const origin = request.headers.origin;
    if (!origin || this.origins.has(origin)) return true;
    throw new ForbiddenException({ code: 'UNTRUSTED_ORIGIN', message: 'Origen no permitido.' });
  }
}
