import { bearer, client, login, PDF_MINIMAL, PNG_1PX, register, type Session } from './api';
import type { Credentials, TestApp } from './test-app';

/** Datos completos de un anuncio que cumple las reglas de envío a revisión (falta solo la imagen). */
export function completeListing(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Casa luminosa con jardín en Küsnacht',
    operation: 'sale',
    propertyType: 'house',
    salePrice: 1_850_000,
    address: { street: 'Seestrasse 12', postalCode: '8700', city: 'Zúrich', neighborhood: 'Küsnacht', location: { latitude: 47.318, longitude: 8.583 } },
    area: 180,
    bedrooms: 4,
    bathrooms: 2,
    yearBuilt: 2008,
    description: 'Casa familiar con vistas al lago, jardín privado y garaje doble, a diez minutos del centro.',
    amenities: [],
    contact: { useAccountContact: false, name: 'Familia Keller', email: 'contacto@e2e.nido.test' },
    ...overrides,
  };
}

/** Anunciante particular con la verificación aprobada por un administrador y un plan activo. */
export async function verifiedAdvertiser(t: TestApp, admin: Session, planId = 'private'): Promise<Session> {
  const advertiser = await register(t, { name: 'Jonas Keller', intent: 'publicar', profile: 'particular' });
  const api = client(t);
  const auth = bearer(advertiser.accessToken);

  await expectStatus(
    api.patch('/me/advertiser').set(auth).send({
      kind: 'owner',
      fields: { legalName: 'Jonas Keller', contactEmail: 'jonas@e2e.nido.test', phone: '+41 44 000 00 00', canton: 'ZH' },
      acceptedDeclaration: true,
    }),
    200,
  );
  await expectStatus(api.post('/me/advertiser/documents?kind=identity').set(auth).attach('file', PDF_MINIMAL, { filename: 'id.pdf', contentType: 'application/pdf' }), 201);
  await expectStatus(api.post('/me/advertiser/verification/submit').set(auth), [200, 201]);
  await expectStatus(api.post(`/admin/advertisers/${advertiser.userId}/review`).set(bearer(admin.accessToken)).send({ decision: 'approve' }), [200, 201]);
  await expectStatus(api.put('/me/advertiser/plan').set(auth).send({ planId }), 200);
  return advertiser;
}

/** Crea un anuncio completo con una imagen y lo envía a revisión. Devuelve su id. */
export async function listingInReview(t: TestApp, advertiser: Session, overrides: Record<string, unknown> = {}): Promise<string> {
  const api = client(t);
  const auth = bearer(advertiser.accessToken);
  const created = await expectStatus(api.post('/advertiser/properties').set(auth).send(completeListing(overrides)), 201);
  const id = created.body.id as string;
  await expectStatus(api.post(`/advertiser/properties/${id}/media`).set(auth).field('kind', 'image').attach('file', PNG_1PX, { filename: 'fachada.png', contentType: 'image/png' }), 201);
  await expectStatus(api.post(`/advertiser/properties/${id}/status`).set(auth).send({ status: 'in_review' }), 200);
  return id;
}

export async function publishedListing(t: TestApp, advertiser: Session, admin: Session, overrides: Record<string, unknown> = {}) {
  const id = await listingInReview(t, advertiser, overrides);
  const res = await expectStatus(client(t).post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'approve' }), [200, 201]);
  return { id, slug: res.body.publicSlug ?? res.body.slug } as { id: string; slug: string };
}

export const adminSession = (t: TestApp, credentials: Credentials) => login(t, credentials);

/** Comprueba el estado HTTP y, si no coincide, muestra el cuerpo para diagnosticar. */
export async function expectStatus<T extends { status: number; body: unknown }>(request: PromiseLike<T>, expected: number | number[]): Promise<T> {
  const res = await request;
  const allowed = Array.isArray(expected) ? expected : [expected];
  if (!allowed.includes(res.status)) {
    throw new Error(`Se esperaba HTTP ${allowed.join('/')} y llegó ${res.status}: ${JSON.stringify(res.body)}`);
  }
  return res;
}
