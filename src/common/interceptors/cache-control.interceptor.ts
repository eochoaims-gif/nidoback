import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

/**
 * Toda respuesta dice cómo puede guardarse: sin esta cabecera, la caché del hosting de la web
 * (SiteGround) guarda las respuestas del proxy `/api/v1` y las sirve a cualquiera, sin mirar la sesión.
 * - Rutas autenticadas, `no-store`: datos privados, nadie los guarda (OWASP API8, ASVS 8.2.1).
 * - Rutas públicas, `no-cache`: se pueden guardar, pero hay que consultar a la API antes de
 *   reutilizarlas (responde 304 si no han cambiado), así que nunca llegan atrasadas.
 */
@Injectable()
export class CacheControlInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') {
      const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
      const response = context.switchToHttp().getResponse<Response>();
      response.setHeader('Cache-Control', isPublic ? 'no-cache' : 'no-store');
      if (!isPublic) response.setHeader('Pragma', 'no-cache');
    }
    return next.handle();
  }
}
