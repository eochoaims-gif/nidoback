import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { bearer, client, errorCode, errorReason, login, PDF_MINIMAL, register, type Session } from './support/api';
import { createAdmin, createTestApp, resetDatabase, type TestApp } from './support/test-app';

const MB = 1024 * 1024;
const picture = () => sharp({ create: { width: 900, height: 300, channels: 3, background: '#aa3322' } });

describe('Foto de perfil (e2e)', () => {
  let t: TestApp;
  let user: Session;

  const upload = (data: Buffer, contentType: string, filename = 'foto.jpg') =>
    client(t).post('/users/me/avatar').set(bearer(user.accessToken)).attach('file', data, { filename, contentType });
  const folder = (userId = user.userId) => join(process.env.STORAGE_LOCAL_DIR!, 'public', 'avatars', userId);
  const filesOf = (userId = user.userId) => (existsSync(folder(userId)) ? readdirSync(folder(userId)) : []);

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    t.throttler.reset();
    user = await register(t);
  });

  it('una cuenta sin foto recibe avatarUrl null', async () => {
    const me = await client(t).get('/users/me').set(bearer(user.accessToken));
    expect(me.body).toMatchObject({ avatarUrl: null, hasPassword: true });
  });

  it.each(['jpeg', 'png', 'webp'] as const)('acepta %s y lo guarda en WebP 512 × 512 sin metadatos', async (format) => {
    const source = await picture().withExif({ IFD0: { Copyright: 'privado' } }).toFormat(format).toBuffer();
    const res = await upload(source, `image/${format}`, 'Laura Meier en casa.jpg');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: user.userId, email: user.email });
    expect(res.body.avatarUrl).toMatch(new RegExp(`/avatars/${user.userId}/[0-9a-f-]{36}\\.webp$`));
    const [file] = filesOf();
    const metadata = await sharp(readFileSync(join(folder(), file))).metadata();
    expect(metadata).toMatchObject({ format: 'webp', width: 512, height: 512 });
    expect(metadata.exif).toBeUndefined();
    const stored = await t.prisma.storedFile.findFirstOrThrow({ where: { ownerId: user.userId } });
    expect(stored.originalName).toBe('foto-de-perfil.webp');
  });

  it('la foto sale en todas las respuestas con los datos de la cuenta', async () => {
    const { avatarUrl } = (await upload(await picture().jpeg().toBuffer(), 'image/jpeg')).body;
    const auth = bearer(user.accessToken);
    expect((await client(t).get('/auth/me').set(auth)).body.avatarUrl).toBe(avatarUrl);
    expect((await client(t).patch('/users/me').set(auth).send({ region: 'Bern' })).body.avatarUrl).toBe(avatarUrl);
    expect((await client(t).post('/auth/login').send({ email: user.email, password: user.password })).body.user.avatarUrl).toBe(avatarUrl);

    const admin = await login(t, await createAdmin(t.prisma));
    const list = await client(t).get(`/admin/users?q=${encodeURIComponent(user.email)}`).set(bearer(admin.accessToken));
    expect(list.body.items).toEqual([expect.objectContaining({ id: user.userId, avatarUrl })]);
  });

  it('al cambiarla se borra la anterior; al quitarla no queda ninguna y repetirlo no es un error', async () => {
    const data = await picture().jpeg().toBuffer();
    const first = (await upload(data, 'image/jpeg')).body.avatarUrl;
    const second = (await upload(data, 'image/jpeg')).body.avatarUrl;
    expect(second).not.toBe(first);
    expect(filesOf()).toHaveLength(1);
    expect(second).toContain(filesOf()[0]);

    for (let i = 0; i < 2; i++) {
      const res = await client(t).delete('/users/me/avatar').set(bearer(user.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.avatarUrl).toBeNull();
    }
    expect(filesOf()).toHaveLength(0);
    expect(await t.prisma.storedFile.count({ where: { ownerId: user.userId } })).toBe(0);
  });

  it('dos subidas a la vez dejan una sola foto', async () => {
    const data = await picture().jpeg().toBuffer();
    const both = await Promise.all([upload(data, 'image/jpeg'), upload(data, 'image/jpeg')]);
    expect(both.map((res) => res.status)).toEqual([200, 200]);
    expect(filesOf()).toHaveLength(1);
    expect(await t.prisma.storedFile.count({ where: { ownerId: user.userId } })).toBe(1);
  });

  it('rechaza archivos no válidos y conserva la foto que había', async () => {
    const { avatarUrl } = (await upload(await picture().jpeg().toBuffer(), 'image/jpeg')).body;

    const missing = await client(t).post('/users/me/avatar').set(bearer(user.accessToken));
    expect([missing.status, errorCode(missing)]).toEqual([400, 'file_required']);
    for (const [data, type] of [[PDF_MINIMAL, 'application/pdf'], [PDF_MINIMAL, 'image/jpeg'], [await picture().gif().toBuffer(), 'image/gif']] as const) {
      const res = await upload(data, type);
      expect([res.status, errorCode(res)]).toEqual([415, 'file_type_not_allowed']);
    }
    const damaged = await upload(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(64)]), 'image/jpeg');
    expect(damaged.status).toBe(415);
    const big = await upload(Buffer.alloc(5 * MB + 1, 0xff), 'image/jpeg');
    expect(big.status).toBe(413);

    expect((await client(t).get('/users/me').set(bearer(user.accessToken))).body.avatarUrl).toBe(avatarUrl);
    expect(filesOf()).toHaveLength(1);
  });

  it('exige sesión', async () => {
    const res = await client(t).post('/users/me/avatar').attach('file', await picture().jpeg().toBuffer(), { filename: 'a.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(401);
    expect(errorReason(res)).toBeTruthy();
    expect((await client(t).delete('/users/me/avatar')).status).toBe(401);
  });

  it('al eliminar la cuenta se borran su foto y su carpeta, no las de otras cuentas', async () => {
    const other = user;
    await upload(await picture().jpeg().toBuffer(), 'image/jpeg');
    user = await register(t);
    await upload(await picture().jpeg().toBuffer(), 'image/jpeg');

    const res = await client(t).delete('/users/me').set(bearer(user.accessToken)).send({ password: user.password });
    expect(res.status).toBe(204);
    expect(existsSync(folder())).toBe(false);
    expect(filesOf(other.userId)).toHaveLength(1);
  });
});
