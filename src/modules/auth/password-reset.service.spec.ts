import { BadRequestException } from '@nestjs/common';
import { Locale } from '../../generated/prisma/client';
import type { MailMessage } from '../mail/mailer';
import { hashResetToken, PasswordResetService } from './password-reset.service';

const user = { id: 'u1', email: 'maja@example.com', name: 'Maja', language: Locale.de_CH };

function setup(overrides: { recent?: number; record?: unknown } = {}) {
  const sent: MailMessage[] = [];
  const tx = {
    passwordResetToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    user: { update: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
  };
  const prisma = {
    user: { findUnique: jest.fn(({ where }: { where: { email: string } }) => (where.email === user.email ? user : null)) },
    passwordResetToken: {
      count: jest.fn().mockResolvedValue(overrides.recent ?? 0),
      updateMany: jest.fn(),
      create: jest.fn(),
      findUnique: jest.fn().mockResolvedValue(overrides.record ?? null),
    },
    $transaction: jest.fn((arg: unknown) => (typeof arg === 'function' ? (arg as (t: typeof tx) => unknown)(tx) : Promise.all(arg as unknown[]))),
  };
  const config = { get: (key: string) => ({ PASSWORD_RESET_TTL_MINUTES: 30, PASSWORD_RESET_URL: 'https://nido.ch/{locale}/restablecer-contrasena' })[key] };
  const mailer = { send: jest.fn((message: MailMessage) => { sent.push(message); return Promise.resolve(); }) };
  const hasher = { hash: jest.fn().mockResolvedValue('argon-hash') };
  const security = { record: jest.fn() };
  const service = new PasswordResetService(prisma as never, hasher as never, mailer as never, config as never, security as never);
  return { service, prisma, tx, sent };
}

describe('PasswordResetService', () => {
  it('no envía nada si el correo no tiene cuenta', async () => {
    const { service, sent, prisma } = setup();
    await expect(service.issue('nadie@example.com', {})).resolves.toBeNull();
    expect(sent).toHaveLength(0);
    expect(prisma.passwordResetToken.create).not.toHaveBeenCalled();
  });

  it('guarda solo el hash y envía un enlace con el token en el fragmento y el idioma del usuario', async () => {
    const { service, sent, prisma } = setup();
    const token = await service.issue(user.email, { ip: '127.0.0.1' });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const data = prisma.passwordResetToken.create.mock.calls[0][0].data;
    expect(data.tokenHash).toBe(hashResetToken(token!));
    expect(JSON.stringify(data)).not.toContain(token);
    expect(sent[0].to).toBe(user.email);
    expect(sent[0].text).toContain(`https://nido.ch/de-CH/restablecer-contrasena#token=${token}`);
    expect(sent[0].subject).toContain('Passwort');
  });

  it('respeta el intervalo entre envíos', async () => {
    const { service, sent } = setup({ recent: 1 });
    await expect(service.issue(user.email, {})).resolves.toBeNull();
    expect(sent).toHaveLength(0);
  });

  it.each([
    ['inexistente', null],
    ['usado', { id: 't1', userId: 'u1', usedAt: new Date(), expiresAt: new Date(Date.now() + 60_000), user }],
    ['caducado', { id: 't1', userId: 'u1', usedAt: null, expiresAt: new Date(Date.now() - 1), user }],
  ])('rechaza un token %s', async (_label, record) => {
    const { service } = setup({ record });
    await expect(service.reset('x'.repeat(43), 'NuevaClave123')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('cambia la contraseña, invalida enlaces, cierra sesiones y avisa', async () => {
    const record = { id: 't1', userId: 'u1', usedAt: null, expiresAt: new Date(Date.now() + 60_000), user };
    const { service, tx, sent } = setup({ record });
    await service.reset('x'.repeat(43), 'NuevaClave123');
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { passwordHash: 'argon-hash', tokenVersion: { increment: 1 }, failedLoginCount: 0, lockedUntil: null },
    });
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1', revokedAt: null } }));
    expect(tx.passwordResetToken.updateMany).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    expect(sent[0].subject).toContain('geändert');
  });

  it('rechaza una contraseña débil o con datos personales antes de usar el token', async () => {
    const record = { id: 't1', userId: 'u1', usedAt: null, expiresAt: new Date(Date.now() + 60_000), user };
    const { service, tx } = setup({ record });
    await expect(service.reset('x'.repeat(43), 'password123')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.reset('x'.repeat(43), 'maja-casa-2026')).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.passwordResetToken.updateMany).not.toHaveBeenCalled();
  });

  it('rechaza si otra petición ya reclamó el token', async () => {
    const record = { id: 't1', userId: 'u1', usedAt: null, expiresAt: new Date(Date.now() + 60_000), user };
    const { service, tx } = setup({ record });
    tx.passwordResetToken.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.reset('x'.repeat(43), 'NuevaClave123')).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});
