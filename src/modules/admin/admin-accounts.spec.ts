import { Role } from '../../generated/prisma/client';
import { AdminAccountError, adminPasswordIssues, createAdminAccount } from './admin-accounts';

const hasher = { hash: jest.fn(async (password: string) => `hash(${password.length})`) };

function prismaMock(existing: { id: string; role: Role } | null) {
  return {
    user: {
      findUnique: jest.fn().mockResolvedValue(existing),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({ id: 'nuevo' }),
    },
  };
}

const strong = 'Torre-azul-Lago-2026';

describe('createAdminAccount', () => {
  beforeEach(() => hasher.hash.mockClear());

  it('crea un administrador nuevo con la contraseña hasheada y el correo normalizado', async () => {
    const prisma = prismaMock(null);
    const result = await createAdminAccount(prisma as never, hasher, { email: '  Ana.Weber@Nido.CH ', name: 'Ana Weber', password: strong });

    expect(result).toEqual({ outcome: 'created', userId: 'nuevo', email: 'ana.weber@nido.ch' });
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ email: 'ana.weber@nido.ch', role: Role.ADMIN, passwordHash: 'hash(20)' }) }),
    );
    expect(JSON.stringify(prisma.user.create.mock.calls)).not.toContain(strong);
  });

  it('no cambia nada si ya es administrador', async () => {
    const prisma = prismaMock({ id: 'a1', role: Role.ADMIN });
    await expect(createAdminAccount(prisma as never, hasher, { email: 'a@nido.ch', name: 'Ana', password: strong })).resolves.toMatchObject({ outcome: 'already_admin' });
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('no promueve una cuenta existente sin --promote', async () => {
    const prisma = prismaMock({ id: 'u1', role: Role.USER });
    await expect(createAdminAccount(prisma as never, hasher, { email: 'a@nido.ch', name: 'Ana', password: strong })).rejects.toMatchObject({ reason: 'user_exists' });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('promueve con --promote, sin tocar la contraseña y cerrando sus sesiones', async () => {
    const prisma = prismaMock({ id: 'u1', role: Role.ADVERTISER });
    await expect(createAdminAccount(prisma as never, hasher, { email: 'a@nido.ch', name: 'Ana', promote: true })).resolves.toMatchObject({ outcome: 'promoted', userId: 'u1' });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { role: Role.ADMIN, tokenVersion: { increment: 1 } } });
    expect(hasher.hash).not.toHaveBeenCalled();
  });

  it.each([
    [{ email: 'no-es-correo', name: 'Ana Weber', password: strong }, 'invalid_email'],
    [{ email: 'a@nido.ch', name: 'A', password: strong }, 'invalid_name'],
    [{ email: 'a@nido.ch', name: 'Ana Weber' }, 'password_required'],
    [{ email: 'a@nido.ch', name: 'Ana Weber', password: 'Corta-1' }, 'weak_password'],
  ])('rechaza datos no válidos (%#)', async (input, reason) => {
    const prisma = prismaMock(null);
    const error = await createAdminAccount(prisma as never, hasher, input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AdminAccountError);
    expect((error as AdminAccountError).reason).toBe(reason);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
});

describe('adminPasswordIssues', () => {
  it('exige 12 caracteres y aplica la política general', () => {
    expect(adminPasswordIssues('Casa-azul-7', { email: 'a@nido.ch', name: 'Ana' })).toContain('too_short');
    expect(adminPasswordIssues('password123', { email: 'a@nido.ch', name: 'Ana' })).toContain('common');
    expect(adminPasswordIssues('WeberWeber-2026', { email: 'ana@nido.ch', name: 'Ana Weber' })).toContain('personal');
    expect(adminPasswordIssues(strong, { email: 'ana@nido.ch', name: 'Ana Weber' })).toEqual([]);
  });
});
