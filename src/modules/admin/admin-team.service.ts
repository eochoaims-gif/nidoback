import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma, RegisterIntent, Role } from '../../generated/prisma/client';
import { SecurityEvents } from '../../common/security/security-events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { PasswordHasher, PENDING_PASSWORD_HASH } from '../auth/password-hasher.service';
import { PasswordResetService } from '../auth/password-reset.service';
import { fromApiLocale } from '../users/user.mapper';
import { AdminUsersService } from './admin-users.service';
import type { AdminInvitationDto, InviteAdminDto, RevokeAdminDto } from './dto/admin-team.dto';

const INVITATION_TTL_MINUTES = 24 * 60;

/**
 * Altas y bajas de administradores desde el panel. Nadie conoce la contraseña de otro: se crea la cuenta
 * sin contraseña y se devuelve un enlace de un solo uso para que la persona invitada elija la suya.
 */
@Injectable()
export class AdminTeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
    private readonly passwords: PasswordResetService,
    private readonly users: AdminUsersService,
    private readonly security: SecurityEvents,
  ) {}

  /** Solo cuentas nuevas: quien publica anuncios no debe poder aprobarlos. */
  async invite(adminId: string, dto: InviteAdminDto): Promise<AdminInvitationDto> {
    await this.confirmPassword(adminId, dto.password);
    const user = await this.prisma.user
      .create({
        data: {
          email: dto.email, name: dto.name, passwordHash: PENDING_PASSWORD_HASH, role: Role.ADMIN, intent: RegisterIntent.buscar,
          language: fromApiLocale(dto.language ?? 'es'),
        },
        select: { id: true },
      })
      .catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'Ya existe una cuenta con ese correo. Use otro para la administración.' });
        }
        throw error;
      });
    this.security.record('admin_invited', { userId: user.id, detail: `admin=${adminId}` });
    return this.issueInvitation(user.id);
  }

  /** Nuevo enlace (anula el anterior). Solo mientras no haya elegido contraseña: si no, serviría para robar su cuenta. */
  async renewInvitation(adminId: string, userId: string, password: string): Promise<AdminInvitationDto> {
    await this.confirmPassword(adminId, password);
    const user = await this.prisma.user.findFirst({ where: { id: userId, role: Role.ADMIN }, select: { passwordHash: true } });
    if (!user) throw adminNotFound();
    if (user.passwordHash !== PENDING_PASSWORD_HASH) {
      throw new ConflictException({ code: 'INVITATION_ALREADY_ACCEPTED', message: 'Este administrador ya activó su cuenta.' });
    }
    this.security.record('admin_invitation_renewed', { userId, detail: `admin=${adminId}` });
    return this.issueInvitation(userId);
  }

  /**
   * Retira el acceso de administración al instante. La cuenta pasa a ser de usuario normal (se conserva
   * su autoría en el historial); una invitación sin aceptar se borra.
   */
  async revoke(adminId: string, userId: string, dto: RevokeAdminDto): Promise<void> {
    await this.confirmPassword(adminId, dto.password);
    if (adminId === userId) {
      throw new ForbiddenException({ code: 'OWN_ACCOUNT', message: 'No puede retirarse el acceso a sí mismo.' });
    }
    await this.prisma.$transaction(async (tx) => {
      // Bloquea las filas: si dos administradores se retiran el acceso a la vez, siempre queda uno.
      const admins = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "role" = 'ADMIN' ORDER BY "id" FOR UPDATE`;
      if (!admins.some(({ id }) => id === adminId)) {
        throw new ForbiddenException({ code: 'NOT_ADMIN', message: 'Ya no tiene acceso de administración.' });
      }
      if (!admins.some(({ id }) => id === userId)) throw adminNotFound();

      const { count } = await tx.user.deleteMany({ where: { id: userId, passwordHash: PENDING_PASSWORD_HASH } });
      if (count) return;
      await tx.user.update({ where: { id: userId }, data: { role: Role.USER, tokenVersion: { increment: 1 } } });
      await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    this.security.record('admin_revoked', { userId, detail: `admin=${adminId} reason=${dto.reason}` });
  }

  private async issueInvitation(userId: string): Promise<AdminInvitationDto> {
    const { url, expiresAt } = await this.passwords.createLink(userId, INVITATION_TTL_MINUTES);
    return { user: await this.users.findOne(userId), inviteUrl: url, expiresAt: expiresAt.toISOString() };
  }

  private async confirmPassword(adminId: string, password: string): Promise<void> {
    const admin = await this.prisma.user.findUniqueOrThrow({ where: { id: adminId }, select: { passwordHash: true } });
    if (await this.hasher.verify(admin.passwordHash, password)) return;
    this.security.record('login_failed', { userId: adminId, detail: 'admin_team_confirmation' });
    throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'La contraseña no es correcta.' });
  }
}

const adminNotFound = () => new NotFoundException({ code: 'ADMIN_NOT_FOUND', message: 'Administrador no encontrado.' });
