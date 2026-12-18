import { randomBytes } from 'node:crypto';
import request, { type Response, type Test } from 'supertest';
import { E2E_ORIGIN } from '../setup/set-env';
import type { Credentials, TestApp } from './test-app';

export const API = '/api/v1';

/** Cliente HTTP con la cabecera `Origin` del frontend (como haría el navegador). */
export function client(t: TestApp) {
  const withOrigin = (test: Test) => test.set('Origin', E2E_ORIGIN);
  const agent = request(t.http);
  return {
    get: (path: string) => withOrigin(agent.get(API + path)),
    post: (path: string) => withOrigin(agent.post(API + path)),
    put: (path: string) => withOrigin(agent.put(API + path)),
    patch: (path: string) => withOrigin(agent.patch(API + path)),
    delete: (path: string) => withOrigin(agent.delete(API + path)),
    /** Sin cabecera Origin (cliente no navegador o petición de otro sitio). */
    raw: agent,
  };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Contraseña que cumple la política (sin palabras del nombre ni del correo de las cuentas de prueba). */
export const strongPassword = () => `Casa-${randomBytes(9).toString('base64url')}`;

export const uniqueEmail = (prefix: string) => `${prefix}.${randomBytes(4).toString('hex')}@e2e.nido.test`;

/** Valor de una cookie de `Set-Cookie` (`undefined` si no está; '' si se borra). */
export function cookie(res: Response, name: string): string | undefined {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const line = header?.find((value) => value.startsWith(`${name}=`));
  return line ? decodeURIComponent(line.slice(name.length + 1).split(';')[0]) : undefined;
}

export function cookieAttributes(res: Response, name: string): string {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  return header?.find((value) => value.startsWith(`${name}=`)) ?? '';
}

export interface Session extends Credentials {
  accessToken: string;
  refreshToken: string;
  userId: string;
}

export function errorCode(res: Response): string | undefined {
  return (res.body as { error?: { code?: string } }).error?.code;
}

/** Motivo concreto: `details.reason` en 401/403/404/429 (código genérico), si no el propio código. */
export function errorReason(res: Response): string | undefined {
  const error = (res.body as { error?: { code?: string; details?: { reason?: string } } }).error;
  return error?.details?.reason ?? error?.code;
}

export const refreshCookieHeader = (refreshToken: string) => ({ Cookie: `nido_refresh=${encodeURIComponent(refreshToken)}` });

export async function register(
  t: TestApp,
  input: { name?: string; intent?: 'buscar' | 'publicar' | 'ambas'; profile?: 'particular' | 'representante' | 'inmobiliaria' } = {},
): Promise<Session> {
  const credentials = { email: uniqueEmail(input.intent === 'publicar' ? 'anunciante' : 'cliente'), password: strongPassword() };
  const intent = input.intent ?? 'buscar';
  const res = await client(t)
    .post('/auth/register')
    .send({
      name: input.name ?? 'Laura Meier',
      ...credentials,
      intent,
      ...(intent === 'buscar' ? {} : { profile: input.profile ?? 'particular' }),
    });
  if (res.status !== 201) throw new Error(`Registro fallido (${res.status}): ${JSON.stringify(res.body)}`);
  return toSession(res, credentials);
}

export async function login(t: TestApp, credentials: Credentials): Promise<Session> {
  const res = await client(t).post('/auth/login').send({ email: credentials.email, password: credentials.password });
  if (res.status !== 200) throw new Error(`Login fallido (${res.status}): ${JSON.stringify(res.body)}`);
  return toSession(res, credentials);
}

function toSession(res: Response, credentials: Credentials): Session {
  const body = res.body as { accessToken: string; user: { id: string } };
  return { email: credentials.email, password: credentials.password, accessToken: body.accessToken, refreshToken: cookie(res, 'nido_refresh') ?? '', userId: body.user.id };
}

/** PNG 1×1 válido (pasa la comprobación de firma de los archivos). */
export const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export const PDF_MINIMAL = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
