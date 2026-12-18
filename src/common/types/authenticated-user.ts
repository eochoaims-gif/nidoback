import type { Role } from '../../generated/prisma/client';

/** Usuario que se adjunta a `request.user` tras validar el access token. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  role: Role;
}

/** Contenido del access token (JWT). Sin datos personales más allá del correo. */
export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: Role;
  /** `User.tokenVersion` al emitirlo: si no coincide con la BD, el token está revocado. */
  ver: number;
}
