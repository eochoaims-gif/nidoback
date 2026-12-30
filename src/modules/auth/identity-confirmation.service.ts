import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { User } from '../../generated/prisma/client';
import { GoogleTokenVerifier } from './google-token.verifier';
import { PasswordHasher } from './password-hasher.service';

/** Prueba de que quien pide una operación delicada es el dueño de la cuenta, y no alguien con su sesión abierta. */
export interface IdentityProof {
  password?: string;
  /** ID token de Google recién emitido: solo vale para la cuenta de Google vinculada. */
  googleCredential?: string;
}

/** Google da tokens válidos una hora; para confirmar la identidad debe haber entrado ahora. */
const GOOGLE_PROOF_MAX_AGE_MS = 10 * 60_000;

@Injectable()
export class IdentityConfirmation {
  constructor(
    private readonly hasher: PasswordHasher,
    private readonly google: GoogleTokenVerifier,
  ) {}

  async confirm(user: Pick<User, 'passwordHash' | 'googleSub'>, proof: IdentityProof, wrongPasswordMessage: string): Promise<void> {
    if (proof.googleCredential === undefined) {
      if (await this.hasher.verify(user.passwordHash, proof.password ?? '')) return;
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: wrongPasswordMessage });
    }
    const identity = await this.google.verify(proof.googleCredential);
    if (!user.googleSub || identity.sub !== user.googleSub) {
      throw new UnauthorizedException({ code: 'GOOGLE_WRONG_ACCOUNT', message: 'Esa no es la cuenta de Google vinculada.' });
    }
    if (Date.now() - identity.issuedAt.getTime() > GOOGLE_PROOF_MAX_AGE_MS) {
      throw new UnauthorizedException({ code: 'GOOGLE_TOKEN_INVALID', message: 'La confirmación con Google ha caducado: vuelva a entrar con Google.' });
    }
  }
}
