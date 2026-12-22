import { bearer, client, errorReason, register, type Session } from './support/api';
import { adminSession, expectStatus, publishedListing, verifiedAdvertiser } from './support/flows';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

interface Row { userId: string; id: string; propertiesCount: number; activePropertiesCount: number }

describe('Listados de administración: anunciantes y usuarios (e2e)', () => {
  let t: TestApp;
  let admin: Session;
  let verified: Session;
  let agency: Session;
  let fresh: Session;
  let visitor: Session;

  const get = (path: string, session = admin) => client(t).get(path).set(bearer(session.accessToken));
  const rows = async (path: string) => (await expectStatus(get(path), 200)).body.items as Row[];
  const advertisers = async (query: string) => (await rows(`/admin/advertisers?${query}`)).map((row) => row.userId);
  const users = async (query: string) => (await rows(`/admin/users?${query}`)).map((row) => row.id);
  const bulkPlan = (body: object, session = admin) => client(t).post('/admin/advertisers/bulk/plan').set(bearer(session.accessToken)).send(body);

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await adminSession(t, await createAdmin(t.prisma));
    verified = await verifiedAdvertiser(t, admin, 'starter'); // Jonas Keller, ZH
    await publishedListing(t, verified, admin);
    await publishedListing(t, verified, admin);
    await t.prisma.property.create({ data: { slug: 'borrador', title: 'Borrador', ownerId: verified.userId } });
    agency = await register(t, { name: 'Zoe Zimmer', intent: 'publicar', profile: 'inmobiliaria' });
    await t.prisma.advertiserProfile.update({ where: { userId: agency.userId }, data: { companyName: 'Alpen Immobilien', canton: 'BE' } });
    fresh = await register(t, { name: 'beat Meier', intent: 'publicar', profile: 'particular' });
    visitor = await register(t, { name: 'Clara Vogel' });
  });
  afterAll(() => t.close());
  beforeEach(() => t.throttler.reset());

  it('anunciantes: recuentos por fila y comportamiento por defecto', async () => {
    const res = await expectStatus(get('/admin/advertisers'), 200);
    expect(res.body).toMatchObject({ total: 3, page: 1, pageSize: 12, totalPages: 1 });
    expect(res.body.items[0]).toMatchObject({ userId: verified.userId, propertiesCount: 3, activePropertiesCount: 2, createdAt: expect.any(String) });
    expect(res.body.items[1]).toMatchObject({ propertiesCount: 0, activePropertiesCount: 0 });
    expect((await expectStatus(get(`/admin/advertisers/${verified.userId}`), 200)).body).toMatchObject({ propertiesCount: 3, activePropertiesCount: 2 });
  });

  it('anunciantes: orden y filtros', async () => {
    // Nombre visible: empresa o nombre legal, sin distinguir mayúsculas.
    expect(await advertisers('sortBy=name')).toEqual([agency.userId, fresh.userId, verified.userId]);
    expect(await advertisers('sortBy=name&sortOrder=desc&pageSize=1&page=2')).toEqual([fresh.userId]);
    expect((await advertisers('sortBy=propertiesCount&sortOrder=desc&pageSize=100'))[0]).toBe(verified.userId);
    expect(await advertisers('sortBy=createdAt')).toEqual([verified.userId, agency.userId, fresh.userId]);
    expect((await advertisers('sortBy=submittedAt&sortOrder=desc'))[0]).toBe(verified.userId);

    expect(await advertisers('kind=agency')).toEqual([agency.userId]);
    expect(await advertisers('plan=starter')).toEqual([verified.userId]);
    expect((await advertisers('plan=none')).sort()).toEqual([agency.userId, fresh.userId].sort());
    expect(await advertisers('plan=none,starter')).toHaveLength(3);
    expect((await advertisers('canton=ZH,BE')).sort()).toEqual([agency.userId, verified.userId].sort());
    expect(await advertisers('sortBy=name&q=alpen&status=draft&canton=BE')).toEqual([agency.userId]);
    expect(await advertisers('sortBy=name&q=nadie')).toEqual([]);
    for (const query of ['pageSize=101', 'sortBy=feedback', 'kind=otro', 'sortOrder=up']) expect((await get(`/admin/advertisers?${query}`)).status).toBe(400);
  });

  it('anunciantes: recuentos del servidor, también con filtros', async () => {
    const stats = async (query = '') => (await expectStatus(get(`/admin/advertisers/stats${query}`), 200)).body;
    expect(await stats()).toEqual({
      total: 3,
      byStatus: { not_started: 0, draft: 2, in_review: 0, changes_requested: 0, approved: 1, rejected: 0, suspended: 0 },
      byKind: { owner: 2, representative: 0, agency: 1 },
      withoutKind: 0,
      withoutPlan: 2,
    });
    expect(await stats('?q=alpen&kind=agency')).toMatchObject({ total: 1, byStatus: { draft: 1, approved: 0 }, withoutPlan: 1 });
    expect(await stats('?plan=starter')).toMatchObject({ total: 1, withoutPlan: 0 });
  });

  it('usuarios: orden, filtros y recuentos', async () => {
    const [last] = await rows('/admin/users');
    expect(last).toMatchObject({ id: visitor.userId, propertiesCount: 0, activePropertiesCount: 0 });
    expect(await rows('/admin/users?sortBy=propertiesCount&sortOrder=desc&pageSize=1')).toEqual([
      expect.objectContaining({ id: verified.userId, propertiesCount: 3, activePropertiesCount: 2 }),
    ]);
    expect((await users('sortBy=createdAt&sortOrder=asc&pageSize=100'))[0]).toBe(admin.userId);
    expect(await users('role=USER')).toEqual([visitor.userId]);
    expect(await users('role=USER,ADMIN')).toHaveLength(2);
    expect(await users('verification=approved')).toEqual([verified.userId]);
    expect((await get('/admin/users?role=JEFE')).status).toBe(400);
    expect((await get('/admin/users?sortBy=passwordHash')).status).toBe(400);

    await expectStatus(client(t).post(`/admin/users/${visitor.userId}/block`).set(bearer(admin.accessToken)).send({ reason: 'Prueba' }), 200);
    for (const order of ['asc', 'desc']) expect((await users(`sortBy=blockedAt&sortOrder=${order}`))[0]).toBe(visitor.userId);
    await expectStatus(client(t).post('/admin/admins').set(bearer(admin.accessToken)).send({ email: 'pendiente@e2e.nido.test', name: 'Pendiente', password: admin.password }), 201);
    expect((await expectStatus(get('/admin/users/stats'), 200)).body).toEqual({
      total: 6, byRole: { USER: 1, ADVERTISER: 3, ADMIN: 2 }, active: 5, blocked: 1, invitationPending: 1,
    });
  });

  it('plan masivo: aplica a los que lo admiten e informa del resto', async () => {
    // `private` admite menos anuncios de los que `verified` ya tiene activos.
    const res = await expectStatus(bulkPlan({ userIds: [verified.userId, agency.userId, visitor.userId], planId: 'private' }), 200);
    expect(res.body).toEqual({
      updated: 1,
      failed: [{ userId: verified.userId, code: 'plan_limit_exceeded' }, { userId: visitor.userId, code: 'advertiser_not_found' }],
    });
    expect(await advertisers('plan=private')).toEqual([agency.userId]);

    const missing = await bulkPlan({ userIds: [agency.userId], planId: 'inexistente' });
    expect(missing.status).toBe(404);
    expect(errorReason(missing)).toBe('plan_not_found');
    for (const userIds of [[], ['x'], [agency.userId, agency.userId]]) expect((await bulkPlan({ userIds, planId: 'starter' })).status).toBe(400);
  });

  it('solo para administradores', async () => {
    for (const path of ['/admin/advertisers/stats', '/admin/users/stats']) expect((await get(path, verified)).status).toBe(403);
    expect((await bulkPlan({ userIds: [agency.userId], planId: 'starter' }, verified)).status).toBe(403);
  });
});
