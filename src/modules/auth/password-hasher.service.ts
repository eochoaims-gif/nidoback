import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

/** Hash de contraseñas con Argon2id (parámetros recomendados por OWASP). */
@Injectable()
export class PasswordHasher {
  private static readonly OPTIONS = {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  } as const;

  /** Hash ficticio para igualar tiempos cuando el usuario no existe (evita enumeración). */
  private dummyHash: Promise<string> | null = null;

  hash(password: string): Promise<string> {
    return argon2.hash(password, { ...PasswordHasher.OPTIONS, raw: false });
  }

  async verify(hash: string | null, password: string): Promise<boolean> {
    const target = hash ?? (await this.getDummyHash());
    try {
      const valid = await argon2.verify(target, password);
      return hash !== null && valid;
    } catch {
      return false;
    }
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= this.hash('nido-dummy-password-for-timing');
    return this.dummyHash;
  }
}
