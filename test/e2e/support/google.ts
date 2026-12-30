import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { GoogleTokenVerifier } from '../../../src/modules/auth/google-token.verifier';
import type { TestApp } from './test-app';

const KEY_ID = 'clave-de-prueba';
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });

/** La API usa estas claves en vez de descargar las de Google: el resto de la verificación es la real. */
export function useTestGoogleKeys(t: TestApp): jest.SpyInstance {
  const { client } = t.app.get(GoogleTokenVerifier) as unknown as { client: { getFederatedSignonCertsAsync(): Promise<unknown> } };
  const pem = google.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return jest.spyOn(client, 'getFederatedSignonCertsAsync').mockResolvedValue({ certs: { [KEY_ID]: pem }, format: 'PEM' });
}

export interface GoogleClaims {
  sub: string;
  email: string;
  [claim: string]: unknown;
}

/** ID token como los de Google. `forged` lo firma otra clave. */
export function googleToken(claims: Partial<GoogleClaims> = {}, { forged = false } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${encode({ alg: 'RS256', kid: KEY_ID, typ: 'JWT' })}.${encode({
    iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_ID, iat: now, exp: now + 3600,
    sub: randomUUID(), email: `${randomUUID().slice(0, 8)}@e2e.nido.test`, email_verified: true, name: 'Maja Keller', ...claims,
  })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign((forged ? stranger : google).privateKey).toString('base64url')}`;
}
