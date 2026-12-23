import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Para rutas @Public(): identifica al usuario si envía una sesión válida y, si no, lo trata como anónimo. */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  override handleRequest<TUser>(_error: unknown, user: TUser): TUser {
    return (user || undefined) as TUser;
  }
}
