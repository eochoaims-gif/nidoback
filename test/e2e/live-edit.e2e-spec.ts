import { bearer, client, errorCode, type Session } from './support/api';
import { adminSession, expectStatus, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const MOVED = { street: 'Marktgasse 5', postalCode: '3011', city: 'Bern', neighborhood: '', location: { latitude: 46.948, longitude: 7.4474 } };

describe('Edición de anuncios publicados según el campo (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let owner: Session;
  let id: string;
  let slug: string;

  const path = () => `/advertiser/properties/${id}`;
  const read = async () => (await expectStatus(client(t).get(path()).set(bearer(owner.accessToken)), 200)).body;
  const save = (body: object) => client(t).put(path()).set(bearer(owner.accessToken)).send(body);
  const move = (status: string) => client(t).post(`${path()}/status`).set(bearer(owner.accessToken)).send({ status });
  const history = async () => (await expectStatus(client(t).get(`/admin/properties/${id}/history`).set(bearer(admin.accessToken)), 200)).body as Record<string, unknown>[];
  const inCatalog = async () => (await client(t).get(`/properties/${slug}`)).status === 200;
  /** Lo que envía el formulario: todos los datos, cambien o no. */
  const form = async () => {
    const {
      title, operation, propertyType, salePrice, rentPrice, address, area, lotArea, bedrooms, bathrooms, halfBathrooms, livingRooms, kitchens,
      parking, floor, yearBuilt, heating, energyRating, description, characteristics, amenities, customAmenities, contact,
    } = await read();
    return {
      title, operation, propertyType, salePrice, rentPrice, address, area, lotArea, bedrooms, bathrooms, halfBathrooms, livingRooms, kitchens,
      parking, floor, yearBuilt, heating, energyRating, description, characteristics, amenities, customAmenities, contact,
    };
  };

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    owner = await verifiedAdvertiser(t, admin, 'private'); // un solo anuncio activo
    id = (await publishedListing(t, owner, admin)).id;
    slug = (await read()).publicSlug;
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  it('guardar sin cambios no toca el anuncio ni el historial', async () => {
    const before = await read();
    expect(before).toMatchObject({ status: 'published', editable: false, editing: 'partial' });
    expect((await expectStatus(save(await form()), 200)).body.updatedAt).toBe(before.updatedAt);
    expect((await history())[0].action).toBe('approved');
  });

  it('precio, descripción y contacto: al instante, visibles y con historial', async () => {
    const data = await form();
    const contact = { ...data.contact, useAccountContact: false, name: 'Otra persona', phone: '+41 44 123 45 67' };
    const res = await expectStatus(save({ ...data, salePrice: data.salePrice - 10_000, contact }), 200);
    expect(res.body).toMatchObject({ status: 'published', salePrice: data.salePrice - 10_000, contact: { name: 'Otra persona' } });
    expect(await inCatalog()).toBe(true);

    const [entry] = await history();
    expect(entry).toMatchObject({ action: 'edited', fromStatus: 'published', toStatus: 'published', actor: { id: owner.userId } });
    expect(entry.changes).toEqual(expect.arrayContaining([{ field: 'salePrice', from: data.salePrice, to: data.salePrice - 10_000 }, { field: 'contact' }]));
    expect(JSON.stringify(entry)).not.toContain('Otra persona');
    expect((await history())[1].changes).toBeNull();
  });

  it('no permite dejar publicado un anuncio con datos obligatorios vacíos', async () => {
    const res = await save({ description: 'Corta' });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'property_incomplete', details: { issues: ['description'] } });
  });

  it('ubicación y archivos: exigen revisión y no guardan nada', async () => {
    const before = await read();
    const res = await save({ ...(await form()), title: 'Nuevo título', address: MOVED });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'review_required', details: { status: 'published' } });
    expect([...res.body.error.details.fields].sort()).toEqual(expect.arrayContaining(['address', 'city', 'mapPoint', 'postalCode']));
    expect(errorCode(await client(t).delete(`${path()}/media/${before.media[0].id}`).set(bearer(owner.accessToken)))).toBe('review_required');
    expect(await read()).toEqual(before);
  });

  it('pausado: tampoco se puede cambiar la ubicación y reactivar sin revisión', async () => {
    await expectStatus(move('paused'), 200);
    expect(errorCode(await save({ address: MOVED }))).toBe('review_required');
    await expectStatus(save({ title: 'Casa en pausa' }), 200);
    expect((await expectStatus(move('published'), 200)).body.title).toBe('Casa en pausa');
  });

  it('con confirmación: vuelve a borrador, se cambia y pasa por revisión', async () => {
    expect((await expectStatus(move('draft'), 200)).body).toMatchObject({ status: 'draft', editing: 'full', publicSlug: null });
    expect(await inCatalog()).toBe(false);
    await expectStatus(save({ ...(await form()), address: MOVED }), 200);
    await expectStatus(move('in_review'), 200);
    expect(errorCode(await save({ salePrice: 1 }))).toBe('property_not_editable');
    await expectStatus(client(t).post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'approve' }), 200);
    expect(await read()).toMatchObject({ status: 'published', address: { city: 'Bern', location: MOVED.location } });
    expect((await history()).slice(0, 3).map((item) => item.action)).toEqual(['approved', 'submitted', 'owner_status']);
  });

  it('vendido: no se edita', async () => {
    await expectStatus(move('sold'), 200);
    expect((await read()).editing).toBe('none');
    expect(errorCode(await save({ title: 'Otro' }))).toBe('property_not_editable');
  });
});
