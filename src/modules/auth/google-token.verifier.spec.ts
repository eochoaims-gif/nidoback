import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation';
import { GoogleTokenVerifier } from './google-token.verifier';

const verifierWith = (clientId?: string) => new GoogleTokenVerifier({ get: () => clientId } as unknown as ConfigService<EnvironmentVariables, true>);

describe('GoogleTokenVerifier', () => {
  // Sin audiencia, la librería aceptaría tokens emitidos para cualquier otra web.
  it.each([undefined, '', '   '])('sin GOOGLE_CLIENT_ID (%p) no verifica nada: responde 503', async (clientId) => {
    await expect(verifierWith(clientId).verify('a.b.c')).rejects.toMatchObject({ status: 503, response: { code: 'GOOGLE_UNAVAILABLE' } });
  });
});
