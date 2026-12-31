import { bearer, client, errorCode, PNG_1PX, type Session } from './support/api';
import { adminSession, completeListing, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const REASON = 'Las fotos no corresponden al inmueble.';
const TOUR = {
  title: 'Recorrido', startSceneId: 'salon', floors: [{ id: 'pb', name: 'Planta baja', level: 0 }],
  scenes: [{ id: 'salon', floorId: 'pb', name: 'Salón', panoramaUrl: 'https://example.com/salon.jpg', connections: [] }],
};

describe('Reenviar a revisión un anuncio rechazado (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let owner: Session;

  const asOwner = () => bearer(owner.accessToken);
  const asAdmin = () => bearer(admin.accessToken);
  const path = (id: string) => `/advertiser/properties/${id}`;
  const mine = async (id: string) => (await expectStatus(client(t).get(path(id)).set(asOwner()), 200)).body;
  const seen = async (id: string) => (await expectStatus(client(t).get(`/admin/properties/${id}`).set(asAdmin()), 200)).body;
  const row = async (id: string) => (await expectStatus(client(t).get('/admin/properties?pageSize=100').set(asAdmin()), 200)).body.items.find((item: { id: string }) => item.id === id);
  const save = async (id: string, body: object) => (await expectStatus(client(t).patch(path(id)).set(asOwner()).send(body), 200)).body;
  const move = (id: string, status: string) => client(t).post(`${path(id)}/status`).set(asOwner()).send({ status });
  const review = (id: string, decision: string, note: string | undefined = REASON) =>
    expectStatus(client(t).post(`/admin/properties/${id}/review`).set(asAdmin()).send({ decision, note }), 200);
  const upload = async (id: string) =>
    (await expectStatus(client(t).post(`${path(id)}/media`).set(asOwner()).field('kind', 'image').attach('file', PNG_1PX, { filename: 'a.png', contentType: 'image/png' }), 201)).body.id as string;
  const rejected = async (photos = 0) => {
    const id = await listingInReview(t, owner);
    if (photos) {
      await expectStatus(move(id, 'draft'), 200);
      for (let n = 0; n < photos; n++) await upload(id);
      await expectStatus(move(id, 'in_review'), 200);
    }
    await review(id, 'reject');
    return id;
  };
  const cannotSend = async (id: string) => {
    const res = await move(id, 'in_review');
    expect([res.status, errorCode(res)]).toEqual([409, 'unchanged_since_rejection']);
  };
  const flag = async (id: string) => (await mine(id)).editedSinceRejection;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    owner = await verifiedAdvertiser(t, admin, 'business');
    await t.prisma.plan.update({ where: { id: 'business' }, data: { maxActiveListings: 500 } });
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  it('sin cambios no se reenvía; con un cambio, va directo a revisión y administración ve el rechazo', async () => {
    const id = await rejected();
    expect(await mine(id)).toMatchObject({ status: 'rejected', rejectionReason: REASON, editedSinceRejection: false, availableTransitions: ['in_review', 'draft'] });
    expect((await seen(id)).previousRejection).toBeNull(); // ya no está en revisión
    await cannotSend(id);
    expect((await mine(id)).status).toBe('rejected');

    expect(await save(id, { title: 'Casa con las fotos correctas' })).toMatchObject({ status: 'rejected', editedSinceRejection: true });
    expect((await expectStatus(move(id, 'in_review'), 200)).body).toMatchObject({ status: 'in_review', editedSinceRejection: null, rejectionReason: null });

    const previousRejection = { at: expect.any(String), reason: REASON };
    expect((await seen(id)).previousRejection).toEqual(previousRejection);
    expect((await row(id)).previousRejection).toEqual(previousRejection);
    const highlighted = await expectStatus(client(t).patch(`/admin/properties/${id}/highlight`).set(asAdmin()).send({ featured: true }), 200);
    expect(highlighted.body.previousRejection).toEqual(previousRejection);
    const history = (await expectStatus(client(t).get(`/admin/properties/${id}/history`).set(asAdmin()), 200)).body as object[];
    expect(history.find((item) => (item as { action: string }).action === 'submitted')).toMatchObject({ fromStatus: 'rejected', toStatus: 'in_review' });
  });

  it('pasar por borrador no evita la condición', async () => {
    const id = await rejected();
    expect((await expectStatus(move(id, 'draft'), 200)).body.editedSinceRejection).toBe(false);
    await cannotSend(id);
    await save(id, { salePrice: 123_456 });
    expect(await flag(id)).toBe(true);
    await expectStatus(move(id, 'in_review'), 200);
    expect((await seen(id)).previousRejection.reason).toBe(REASON);
  });

  it('guardar lo mismo no cuenta: datos completos, mismo orden de fotos o borrar un recorrido que no existe', async () => {
    const id = await rejected(1);
    const { media, title, salePrice, description, amenities, contact } = await mine(id);
    await save(id, { title, salePrice, description, amenities, contact });
    await save(id, {});
    await expectStatus(client(t).put(`${path(id)}/media/order`).set(asOwner()).send({ kind: 'image', mediaIds: media.map((item: { id: string }) => item.id) }), 200);
    await expectStatus(client(t).delete(`${path(id)}/tour`).set(asOwner()), [200, 204]);
    expect(await flag(id)).toBe(false);
    await cannotSend(id);
  });

  it.each([
    ['ubicación', (id: string) => save(id, { address: { street: 'Marktgasse 5', postalCode: '3011', city: 'Bern', neighborhood: '', location: { latitude: 46.948, longitude: 7.4474 } } })],
    ['contacto', (id: string) => save(id, { contact: { useAccountContact: false, name: 'Otra persona', email: 'otra@e2e.nido.test', phone: '+41 44 000 00 00' } })],
    ['añadir una foto', (id: string) => upload(id)],
    ['quitar una foto', async (id: string) => expectStatus(client(t).delete(`${path(id)}/media/${(await mine(id)).media[0].id}`).set(asOwner()), 204)],
    ['ordenar las fotos', async (id: string) =>
      expectStatus(client(t).put(`${path(id)}/media/order`).set(asOwner()).send({ kind: 'image', mediaIds: (await mine(id)).media.map((item: { id: string }) => item.id).reverse() }), 200)],
    ['recorrido virtual', (id: string) => expectStatus(client(t).put(`${path(id)}/tour`).set(asOwner()).send(TOUR), 200)],
  ])('cuenta como cambio: %s', async (_name, change) => {
    const id = await rejected(1);
    await change(id);
    expect(await flag(id)).toBe(true);
    await expectStatus(move(id, 'in_review'), 200);
  });

  it('guardar el mismo recorrido no cuenta', async () => {
    const id = await listingInReview(t, owner);
    await expectStatus(client(t).put(`${path(id)}/tour`).set(asOwner()).send(TOUR), 200);
    await review(id, 'reject');
    await expectStatus(client(t).put(`${path(id)}/tour`).set(asOwner()).send(TOUR), 200);
    expect(await flag(id)).toBe(false);
    await expectStatus(client(t).put(`${path(id)}/tour`).set(asOwner()).send({ ...TOUR, title: 'Otro' }), 200);
    expect(await flag(id)).toBe(true);
  });

  it('el reenvío mantiene las validaciones de siempre', async () => {
    const id = await rejected();
    await save(id, { description: 'Corta' });
    const res = await move(id, 'in_review');
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'property_incomplete', details: { issues: ['description'] } });
    expect(await mine(id)).toMatchObject({ status: 'rejected', editedSinceRejection: true });
  });

  it('un segundo rechazo vuelve a exigir cambios; retirar y reenviar no', async () => {
    const id = await rejected();
    await save(id, { salePrice: 1 });
    await expectStatus(move(id, 'in_review'), 200);
    await expectStatus(move(id, 'draft'), 200);
    expect(await flag(id)).toBeNull();
    await expectStatus(move(id, 'in_review'), 200);
    // Sigue siendo el último dictamen.
    expect((await seen(id)).previousRejection.reason).toBe(REASON);
    await review(id, 'reject', 'Precio imposible');
    expect(await mine(id)).toMatchObject({ editedSinceRejection: false, rejectionReason: 'Precio imposible' });
    await cannotSend(id);
    await save(id, { salePrice: 900_000 });
    await expectStatus(move(id, 'in_review'), 200);
    expect((await seen(id)).previousRejection.reason).toBe('Precio imposible');
  });

  it('no marca lo que no viene de un rechazo', async () => {
    const created = await expectStatus(client(t).post('/advertiser/properties').set(asOwner()).send(completeListing()), 201);
    expect(created.body.editedSinceRejection).toBeNull();

    const asked = await listingInReview(t, owner);
    expect(await seen(asked)).toMatchObject({ previousRejection: null });
    await review(asked, 'request_changes');
    expect(await flag(asked)).toBeNull();
    await expectStatus(move(asked, 'in_review'), 200);
    expect((await seen(asked)).previousRejection).toBeNull();

    // Rechazado hace tiempo, pero aprobado después.
    const approved = await rejected();
    await save(approved, { salePrice: 5 });
    await expectStatus(move(approved, 'in_review'), 200);
    await review(approved, 'approve', undefined);
    expect((await seen(approved)).previousRejection).toBeNull();
    await expectStatus(move(approved, 'draft'), 200);
    await expectStatus(move(approved, 'in_review'), 200);
    expect((await seen(approved)).previousRejection).toBeNull();
    expect((await row(approved)).previousRejection).toBeNull();
  });

  it('la ficha pública no lo revela y otro anunciante no puede reenviarlo', async () => {
    const { slug } = await publishedListing(t, owner, admin);
    expect(JSON.stringify((await expectStatus(client(t).get(`/properties/${slug}`), 200)).body)).not.toMatch(/editedSinceRejection|previousRejection/);
    const id = await rejected();
    const other = await verifiedAdvertiser(t, admin, 'business');
    expect((await client(t).post(`${path(id)}/status`).set(bearer(other.accessToken)).send({ status: 'in_review' })).status).toBe(404);
  });

  it('dos envíos a la vez: solo entra uno', async () => {
    const id = await rejected();
    await save(id, { salePrice: 7 });
    const results = await Promise.all([move(id, 'in_review'), move(id, 'in_review')]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
  });
});
