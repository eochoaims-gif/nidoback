import { bearer, client, errorCode, strongPassword, uniqueEmail, type Session } from './support/api';
import { adminSession, completeListing, expectStatus, listingInReview, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

/** Espera a que los listeners asíncronos (notificaciones) terminen. */
async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return read();
}

describe('Teléfono de la cuenta y aviso a administradores (e2e)', () => {
  let t: TestApp;
  let admin: Session;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
  });
  afterAll(() => t.close());

  it('registro con teléfono opcional, normalizado a E.164, y edición desde el perfil', async () => {
    const api = client(t);
    const base = { name: 'Nora Frei', password: strongPassword(), intent: 'buscar' };

    const withPhone = await expectStatus(api.post('/auth/register').send({ ...base, email: uniqueEmail('tel'), phone: '079 123 45 67' }), 201);
    expect(withPhone.body.user.phone).toBe('+41791234567');
    const auth = bearer(withPhone.body.accessToken);
    const me = (await expectStatus(api.get('/auth/me').set(auth), 200)).body;
    expect(me.user?.phone ?? me.phone).toBe('+41791234567');

    const without = await expectStatus(api.post('/auth/register').send({ ...base, email: uniqueEmail('sintel') }), 201);
    expect(without.body.user.phone).toBeNull();

    const invalid = await api.post('/auth/register').send({ ...base, email: uniqueEmail('mal'), phone: '12ab' });
    expect(invalid.status).toBe(400);
    expect(errorCode(invalid)).toBe('validation_error');

    const changed = await expectStatus(api.patch('/users/me').set(auth).send({ phone: '+49 (30) 123-4567' }), 200);
    expect(changed.body.phone).toBe('+49301234567');
    expect((await expectStatus(api.patch('/users/me').set(auth).send({ name: 'Nora F.' }), 200)).body.phone).toBe('+49301234567');
    expect((await api.patch('/users/me').set(auth).send({ phone: 'no' })).status).toBe(400);
    expect((await expectStatus(api.patch('/users/me').set(auth).send({ phone: '' }), 200)).body.phone).toBeNull();
  });

  it('el WhatsApp del anuncio se publica con prefijo de país, o no se publica', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const auth = bearer(advertiser.accessToken);
    const contact = { useAccountContact: false, name: 'Familia Keller', email: 'contacto@e2e.nido.test', phone: '+41 22 000 00 00' };
    const { id, slug } = await publishedListing(t, advertiser, admin, completeListing({ title: 'Con WhatsApp', contact: { ...contact, whatsapp: '079 123 45 67' } }));
    const shown = async () => (await expectStatus(api.get(`/properties/${slug}`), 200)).body.contact.whatsapp;
    expect(await shown()).toBe('+41791234567');

    // Los números guardados antes de normalizar también salen bien.
    await t.prisma.propertyContact.update({ where: { propertyId: id }, data: { whatsappPhone: '+41 (0)79 765 43 21' } });
    expect(await shown()).toBe('+41797654321');

    // Sin prefijo deducible no hay enlace público, pero el anunciante sigue viendo lo que escribió.
    await expectStatus(api.patch(`/advertiser/properties/${id}`).set(auth).send({ contact: { whatsapp: '612 345 678' } }), 200);
    expect(await shown()).toBeNull();
    expect((await expectStatus(api.get(`/advertiser/properties/${id}`).set(auth), 200)).body.contact.whatsapp).toBe('612 345 678');

    await expectStatus(api.patch(`/advertiser/properties/${id}`).set(auth).send({ contact: { whatsapp: null } }), 200);
    expect(await shown()).toBeNull();
  });

  it('con «usar datos de la cuenta» el contacto público usa el teléfono de la cuenta; sin él, el del anuncio', async () => {
    const api = client(t);
    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const auth = bearer(advertiser.accessToken);
    await expectStatus(api.patch('/users/me').set(auth).send({ phone: '+41 44 555 66 77' }), 200);

    const linked = await publishedListing(t, advertiser, admin, completeListing({
      title: 'Con datos de la cuenta',
      contact: { useAccountContact: true, name: 'Familia Keller', email: 'contacto@e2e.nido.test', phone: '+41 22 000 00 00' },
    }));
    const own = await publishedListing(t, advertiser, admin, completeListing({
      title: 'Con contacto propio',
      contact: { useAccountContact: false, name: 'Familia Keller', email: 'contacto@e2e.nido.test', phone: '+41 22 000 00 00' },
    }));
    expect((await expectStatus(api.get(`/properties/${linked.slug}`), 200)).body.contact.phone).toBe('+41445556677');
    expect((await expectStatus(api.get(`/properties/${own.slug}`), 200)).body.contact.phone).toBe('+41220000000');
    // El anuncio nunca cambia el teléfono de la cuenta.
    const user = await t.prisma.user.findUniqueOrThrow({ where: { id: advertiser.userId } });
    expect(user.phone).toBe('+41445556677');
  });

  it('al enviar un anuncio a revisión, cada administrador recibe property_submitted', async () => {
    const api = client(t);
    const secondAdmin = await adminSession(t, await createAdmin(t.prisma));
    const before = (await expectStatus(api.get('/me/notifications/unread-count').set(bearer(admin.accessToken)), 200)).body.count as number;

    const advertiser = await verifiedAdvertiser(t, admin, 'starter');
    const id = await listingInReview(t, advertiser, { title: 'Ático para revisar' });

    for (const session of [admin, secondAdmin]) {
      const list = await eventually(
        async () => (await expectStatus(api.get('/me/notifications').set(bearer(session.accessToken)), 200)).body.items as Array<Record<string, unknown>>,
        (items) => items.some((item) => item.propertyId === id),
      );
      expect(list.find((item) => item.propertyId === id)).toMatchObject({ type: 'property_submitted', category: 'properties', params: { propertyTitle: 'Ático para revisar' } });
    }
    const after = (await expectStatus(api.get('/me/notifications/unread-count').set(bearer(admin.accessToken)), 200)).body.count as number;
    expect(after).toBe(before + 1);
    // El anunciante no recibe ese aviso.
    const own = await expectStatus(api.get('/me/notifications').set(bearer(advertiser.accessToken)), 200);
    expect((own.body.items as Array<{ type: string }>).some((item) => item.type === 'property_submitted')).toBe(false);
  });
});
