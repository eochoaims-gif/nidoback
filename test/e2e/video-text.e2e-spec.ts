import { FilesService } from '../../src/modules/storage/files.service';
import { bearer, client, errorCode, errorReason, PNG_1PX, type Session } from './support/api';
import { adminSession, completeListing, expectStatus, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

/** Cabecera mínima que la API reconoce como MP4. */
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12)]);

describe('Vídeos: título, descripción y máximo por plan (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let owner: Session;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    owner = await verifiedAdvertiser(t, admin, 'starter');
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  const auth = () => bearer(owner.accessToken);
  const mine = (id: string) => `/advertiser/properties/${id}`;
  const draft = async () => (await expectStatus(client(t).post('/advertiser/properties').set(auth()).send(completeListing()), 201)).body.id as string;
  const upload = (id: string, fields: Record<string, string> = {}) => {
    let req = client(t).post(`${mine(id)}/media`).set(auth()).field('kind', 'video');
    for (const [name, value] of Object.entries(fields)) req = req.field(name, value);
    return req.attach('file', MP4, { filename: 'tour.mp4', contentType: 'video/mp4' });
  };
  const image = (id: string, fields: Record<string, string> = {}) => {
    let req = client(t).post(`${mine(id)}/media`).set(auth()).field('kind', 'image');
    for (const [name, value] of Object.entries(fields)) req = req.field(name, value);
    return req.attach('file', PNG_1PX, { filename: 'f.png', contentType: 'image/png' });
  };
  const patch = (id: string, mediaId: string, body: object, who = auth()) => client(t).patch(`${mine(id)}/media/${mediaId}`).set(who).send(body);
  const setStatus = (id: string, status: string) => expectStatus(client(t).post(`${mine(id)}/status`).set(auth()).send({ status }), 200);

  it('se guardan al subir y llegan al anunciante, a la administración, a la copia y a la ficha pública', async () => {
    const id = await draft();
    const first = (await expectStatus(upload(id, { title: '  Salón  ', description: ' Vista al lago ' }), 201)).body;
    expect(first).toMatchObject({ kind: 'video', position: 0, title: 'Salón', description: 'Vista al lago' });
    const second = (await expectStatus(upload(id), 201)).body;
    expect(second).toMatchObject({ position: 1, title: null, description: null });
    expect((await expectStatus(image(id), 201)).body).toMatchObject({ kind: 'image', title: null, description: null });

    const order = { kind: 'video', mediaIds: [second.id, first.id] };
    const reordered = (await expectStatus(client(t).put(`${mine(id)}/media/order`).set(auth()).send(order), 200)).body;
    expect(reordered.map((item: { title: string | null }) => item.title)).toEqual([null, 'Salón']);

    const copy = (await expectStatus(client(t).post(`${mine(id)}/duplicate`).set(auth()), 201)).body;
    const copied = copy.media.filter((item: { kind: string }) => item.kind === 'video');
    expect(copied.map((item: { title: string | null; description: string | null }) => [item.title, item.description])).toEqual([[null, null], ['Salón', 'Vista al lago']]);

    await setStatus(id, 'in_review');
    const review = (await expectStatus(client(t).get(`/admin/properties/${id}`).set(bearer(admin.accessToken)), 200)).body;
    expect(review.videos).toMatchObject([{ title: null, description: null }, { title: 'Salón', description: 'Vista al lago' }]);
    await expectStatus(client(t).post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'approve' }), [200, 201]);

    const slug = (await expectStatus(client(t).get(mine(id)).set(auth()), 200)).body.publicSlug as string;
    const page = (await expectStatus(client(t).get(`/properties/${slug}`), 200)).body;
    expect(page.videoItems).toEqual([
      { url: page.videos[0], title: null, description: null },
      { url: page.videos[1], title: 'Salón', description: 'Vista al lago' },
    ]);
  });

  it('al editar cambia solo lo enviado, y null o vacío lo quita', async () => {
    const id = await draft();
    const { id: mediaId } = (await expectStatus(upload(id, { title: 'Salón', description: 'Vista' }), 201)).body;
    expect((await expectStatus(patch(id, mediaId, { title: 'Cocina' }), 200)).body).toMatchObject({ id: mediaId, title: 'Cocina', description: 'Vista' });
    expect((await expectStatus(patch(id, mediaId, {}), 200)).body).toMatchObject({ title: 'Cocina', description: 'Vista' });
    expect((await expectStatus(patch(id, mediaId, { title: '   ' }), 200)).body).toMatchObject({ title: null, description: 'Vista' });
    expect((await expectStatus(patch(id, mediaId, { description: null }), 200)).body).toMatchObject({ title: null, description: null });
    const saved = (await expectStatus(client(t).get(mine(id)).set(auth()), 200)).body.media[0];
    expect(saved).toMatchObject({ id: mediaId, title: null, description: null });
  });

  it('límites: 80 y 300 caracteres tras recortar; uno más responde 400 por campo', async () => {
    const id = await draft();
    const max = { title: 'a'.repeat(80), description: 'b'.repeat(300) };
    const { id: mediaId } = (await expectStatus(upload(id, { title: ` ${max.title} `, description: ` ${max.description} ` }), 201)).body;
    expect((await expectStatus(client(t).get(mine(id)).set(auth()), 200)).body.media[0]).toMatchObject(max);

    const tooLong = { title: 'a'.repeat(81), description: 'b'.repeat(301) };
    for (const res of [await patch(id, mediaId, tooLong), await upload(id, tooLong)]) {
      expect([res.status, errorCode(res)]).toEqual([400, 'validation_error']);
      expect(JSON.stringify(res.body.error.details)).toMatch(/title.*description/s);
    }
    expect((await patch(id, mediaId, { title: 5 })).status).toBe(400);
    expect((await patch(id, mediaId, { position: 3 })).status).toBe(400);
    const { media } = (await expectStatus(client(t).get(mine(id)).set(auth()), 200)).body;
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject(max);
  });

  it('las fotos no admiten texto: 422 y no se guarda nada', async () => {
    const id = await draft();
    const rejected = await image(id, { title: 'Fachada' });
    expect([rejected.status, errorCode(rejected)]).toEqual([422, 'media_text_not_supported']);
    const photo = (await expectStatus(image(id, { title: ' ' }), 201)).body;
    const edited = await patch(id, photo.id, { description: 'Fachada' });
    expect([edited.status, errorCode(edited)]).toEqual([422, 'media_text_not_supported']);
    expect((await expectStatus(client(t).get(mine(id)).set(auth()), 200)).body.media).toMatchObject([{ id: photo.id, title: null, description: null }]);
  });

  it('en revisión no se edita y publicado exige volver a borrador', async () => {
    const id = await draft();
    await expectStatus(image(id), 201);
    const { id: mediaId } = (await expectStatus(upload(id, { title: 'Original' }), 201)).body;
    await setStatus(id, 'in_review');
    const reviewing = await patch(id, mediaId, { title: 'Otro' });
    expect([reviewing.status, errorCode(reviewing)]).toEqual([409, 'property_not_editable']);

    await expectStatus(client(t).post(`/admin/properties/${id}/review`).set(bearer(admin.accessToken)).send({ decision: 'approve' }), [200, 201]);
    const live = await patch(id, mediaId, { title: 'Otro' });
    expect([live.status, errorCode(live), live.body.error.details.fields]).toEqual([409, 'review_required', ['media']]);
    expect((await expectStatus(client(t).get(mine(id)).set(auth()), 200)).body.media.find((item: { id: string }) => item.id === mediaId).title).toBe('Original');

    await setStatus(id, 'draft');
    expect((await expectStatus(patch(id, mediaId, { title: 'Otro' }), 200)).body.title).toBe('Otro');
  });

  it('nadie más puede editarlo, ni un vídeo de otro anuncio', async () => {
    const id = await draft();
    const { id: mediaId } = (await expectStatus(upload(id, { title: 'Mío' }), 201)).body;
    const other = await verifiedAdvertiser(t, admin, 'starter');
    const foreign = await patch(id, mediaId, { title: 'Ajeno' }, bearer(other.accessToken));
    expect([foreign.status, errorReason(foreign)]).toEqual([404, 'property_not_found']);
    const mixed = await patch(await draft(), mediaId, { title: 'Ajeno' });
    expect([mixed.status, errorReason(mixed)]).toEqual([404, 'media_not_found']);
    expect((await client(t).patch(`${mine(id)}/media/${mediaId}`).send({ title: 'x' })).status).toBe(401);
    expect((await expectStatus(client(t).get(mine(id)).set(auth()), 200)).body.media[0].title).toBe('Mío');
  });

  it('subida directa: el texto se envía al confirmar', async () => {
    const id = await draft();
    const stored = await t.prisma.storedFile.findFirstOrThrow({ where: { mimeType: 'video/mp4' } });
    const { id: _id, createdAt: _createdAt, ...fields } = stored;
    const file = await t.prisma.storedFile.create({ data: { ...fields, storageKey: `properties/${id}/videos/directo.mp4` } });
    // El almacenamiento de las pruebas es local: solo se sustituye la confirmación del proveedor.
    const confirm = jest.spyOn(t.app.get(FilesService), 'completeDirectUpload').mockResolvedValue(file);
    try {
      const url = `${mine(id)}/media/direct-upload/complete`;
      const invalid = await client(t).post(url).set(auth()).send({ uploadToken: 'x'.repeat(20), title: 'a'.repeat(81) });
      expect([invalid.status, confirm.mock.calls.length]).toEqual([400, 0]);
      const saved = await expectStatus(client(t).post(url).set(auth()).send({ uploadToken: 'x'.repeat(20), title: ' Jardín ', description: '' }), 201);
      expect(saved.body).toMatchObject({ kind: 'video', title: 'Jardín', description: null });
    } finally {
      confirm.mockRestore();
    }
  });

  describe('máximo de vídeos del plan', () => {
    const setLimit = (videosPerListing: number | null) =>
      expectStatus(client(t).patch('/admin/plans/starter').set(bearer(admin.accessToken)).send({ videosPerListing }), 200);
    const limits = async (id: string) => (await expectStatus(client(t).get(mine(id)).set(auth()), 200)).body.limits;
    const expectFull = (res: { status: number; body: any }, limit: number) => {
      expect([res.status, res.body.error.code, res.body.error.details]).toEqual([422, 'media_limit_reached', { kind: 'video', limit }]);
    };
    afterEach(() => setLimit(null));

    it('sin valor en el plan se mantiene el general de 3', async () => {
      const id = await draft();
      expect(await limits(id)).toEqual({ videos: 3 });
      for (let i = 0; i < 3; i++) await expectStatus(upload(id), 201);
      expectFull(await upload(id), 3);
    });

    it('el plan puede subirlo o bajarlo; bajarlo no borra nada y solo impide añadir', async () => {
      const id = await draft();
      await setLimit(4);
      expect(await limits(id)).toEqual({ videos: 4 });
      const videos: string[] = [];
      for (let i = 0; i < 4; i++) videos.push((await expectStatus(upload(id), 201)).body.id);
      expectFull(await upload(id), 4);

      await setLimit(2);
      const listing = (await expectStatus(client(t).get(mine(id)).set(auth()), 200)).body;
      expect([listing.limits, listing.media.length]).toEqual([{ videos: 2 }, 4]);
      expect((await expectStatus(patch(id, videos[3], { title: 'Sigue editable' }), 200)).body.title).toBe('Sigue editable');
      await expectStatus(image(id), 201);
      await setStatus(id, 'in_review');
      await setStatus(id, 'draft');

      for (const videoId of videos.slice(0, 2)) await expectStatus(client(t).delete(`${mine(id)}/media/${videoId}`).set(auth()), 204);
      expectFull(await upload(id), 2);
      await expectStatus(client(t).delete(`${mine(id)}/media/${videos[2]}`).set(auth()), 204);
      await expectStatus(upload(id), 201);
    });

    it('0 = sin vídeos: se rechaza ya al pedir la subida directa, y las fotos siguen igual', async () => {
      const id = await draft();
      await setLimit(0);
      expectFull(await upload(id), 0);
      expectFull(await client(t).post(`${mine(id)}/media/direct-upload`).set(auth()).send({ fileName: 'tour.mp4', mimeType: 'video/mp4', size: 1000 }), 0);
      expectFull(await client(t).post(`${mine(id)}/media/direct-upload/complete`).set(auth()).send({ uploadToken: 'x'.repeat(20) }), 0);
      await expectStatus(image(id), 201);
    });

    it('la administración lo guarda y lo valida, y el catálogo de planes lo devuelve', async () => {
      const who = bearer(admin.accessToken);
      expect((await setLimit(50)).body.videosPerListing).toBe(50);
      // Editar otro dato no lo cambia.
      expect((await expectStatus(client(t).patch('/admin/plans/starter').set(who).send({ featured: false }), 200)).body.videosPerListing).toBe(50);
      const plans = (await expectStatus(client(t).get('/plans'), 200)).body as Array<{ id: string; videosPerListing: number | null }>;
      expect(plans.map((plan) => [plan.id, plan.videosPerListing])).toEqual([['private', null], ['starter', 50], ['business', null], ['enterprise', null]]);
      for (const videosPerListing of [-1, 51, 1.5, '3']) {
        const res = await client(t).patch('/admin/plans/starter').set(who).send({ videosPerListing });
        expect([videosPerListing, res.status]).toEqual([videosPerListing, 400]);
      }
      const content = { es: { name: 'Vídeo', description: 'Con vídeos', features: ['Vídeos'] } };
      const base = { priceCHF: 10, maxActiveListings: 1, mode: 'monthly', content };
      expect((await expectStatus(client(t).post('/admin/plans').set(who).send({ ...base, id: 'con-videos', videosPerListing: 6 }), 201)).body.videosPerListing).toBe(6);
      expect((await expectStatus(client(t).post('/admin/plans').set(who).send({ ...base, id: 'sin-valor' }), 201)).body.videosPerListing).toBeNull();
      expect((await client(t).patch('/admin/plans/starter').set(auth()).send({ videosPerListing: 9 })).status).toBe(403);
    });
  });
});
