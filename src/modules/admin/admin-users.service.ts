import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '../../generated/prisma/client';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { SecurityEvents } from '../../common/security/security-events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountService } from '../auth/account.service';
import { FilesService } from '../storage/files.service';
import { PENDING_PASSWORD_HASH } from '../auth/password-hasher.service';
import { TokenService } from '../auth/token.service';
import { countPropertiesByOwner, type OwnerPropertyCounts } from '../properties/domain/property-counts';
import { DomainEvents, PropertyCheckClosedEvent } from '../../common/events/domain-events';
import { OutboxService } from '../outbox/outbox.service';
import { suspendPublishedByAdmin } from '../properties/domain/property-history';
import type { AdminUserDto, AdminUserSortField, AdminUserStatsDto, AdminUsersQueryDto } from './dto/admin-users.dto';

const userSelect = {
  id: true, email: true, name: true, role: true, phone: true, createdAt: true, blockedAt: true, blockedReason: true, passwordHash: true,
  avatar: { select: { storageKey: true, visibility: true } },
  advertiser: { select: { verificationStatus: true, planId: true } },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

/** Gestión de cuentas por un administrador: listado, bloqueo y borrado. Nunca actúa sobre otro administrador. */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly outbox: OutboxService,
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly accounts: AccountService,
    private readonly security: SecurityEvents,
    private readonly files: FilesService,
  ) {}

  private toDto(user: UserRow, counts: OwnerPropertyCounts): AdminUserDto {
    return toAdminUserDto(user, counts, user.avatar && this.files.urlFor(user.avatar));
  }

  async list(query: AdminUsersQueryDto): Promise<Paginated<AdminUserDto>> {
    const where: Prisma.UserWhereInput = {
      ...(query.role?.length ? { role: { in: query.role } } : {}),
      ...(query.verification?.length ? { advertiser: { verificationStatus: { in: query.verification } } } : {}),
      ...(query.status === 'blocked' ? { blockedAt: { not: null } } : query.status === 'active' ? { blockedAt: null } : {}),
      ...(query.q
        ? { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { email: { contains: query.q, mode: 'insensitive' } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: userSelect,
        orderBy: [userOrderBy(query.sortBy, query.sortOrder), { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    const countsOf = await countPropertiesByOwner(this.prisma, rows.map((row) => row.id));
    return paginate(rows.map((row) => this.toDto(row, countsOf(row.id))), total, query.page, query.pageSize);
  }

  async stats(): Promise<AdminUserStatsDto> {
    const [total, roles, blocked, invitationPending] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.groupBy({ by: ['role'], _count: { _all: true }, orderBy: { role: 'asc' } }),
      this.prisma.user.count({ where: { blockedAt: { not: null } } }),
      this.prisma.user.count({ where: { passwordHash: PENDING_PASSWORD_HASH } }),
    ]);
    const byRole = { USER: 0, ADVERTISER: 0, ADMIN: 0 };
    for (const row of roles) byRole[row.role] = (row._count as { _all: number })._all;
    return { total, byRole, active: total - blocked, blocked, invitationPending };
  }

  /**
   * Bloquea la cuenta: no puede iniciar sesión ni renovarla, sus sesiones abiertas se cierran al instante
   * y sus anuncios publicados pasan a suspendidos. Repetirlo sobre una cuenta ya bloqueada actualiza el motivo.
   */
  async block(adminId: string, userId: string, reason: string): Promise<AdminUserDto> {
    await this.assertManageable(userId);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { blockedAt: new Date(), blockedReason: reason, tokenVersion: { increment: 1 } } });
      // El motivo del bloqueo es interno: no se le muestra al anunciante.
      const closed = await suspendPublishedByAdmin(tx, userId, adminId, reason, null);
      for (const id of closed) await this.outbox.enqueue(tx, DomainEvents.PropertyCheckClosed, new PropertyCheckClosedEvent(id));
    });
    this.outbox.dispatch();
    await this.tokens.revokeAllForUser(userId);
    this.security.record('account_blocked', { userId, actorId: adminId, detail: `reason=${reason}` });
    return this.findOne(userId);
  }

  /** Levanta el bloqueo. Los anuncios siguen suspendidos: el anunciante los envía a revisión o los reactiva un administrador. */
  async unblock(adminId: string, userId: string, reason: string): Promise<AdminUserDto> {
    await this.assertManageable(userId);
    await this.prisma.user.update({ where: { id: userId }, data: { blockedAt: null, blockedReason: null } });
    this.security.record('account_unblocked', { userId, actorId: adminId, detail: `reason=${reason}` });
    return this.findOne(userId);
  }

  remove(adminId: string, userId: string, reason: string): Promise<void> {
    return this.accounts.deleteByAdmin(adminId, userId, reason);
  }

  async findOne(userId: string): Promise<AdminUserDto> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: userSelect });
    return this.toDto(user, (await countPropertiesByOwner(this.prisma, [userId]))(userId));
  }

  private async assertManageable(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'Usuario no encontrado.' });
    if (user.role === Role.ADMIN) {
      throw new ForbiddenException({ code: 'ADMIN_ACCOUNT', message: 'No se puede actuar sobre una cuenta de administrador.' });
    }
  }
}

function userOrderBy(sortBy: AdminUserSortField, sort: 'asc' | 'desc'): Prisma.UserOrderByWithRelationInput {
  if (sortBy === 'propertiesCount') return { properties: { _count: sort } };
  if (sortBy === 'blockedAt') return { blockedAt: { sort, nulls: 'last' } };
  return { [sortBy]: sort };
}

function toAdminUserDto(user: UserRow, counts: OwnerPropertyCounts, avatarUrl: string | null): AdminUserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    phone: user.phone,
    avatarUrl,
    createdAt: user.createdAt.toISOString(),
    blockedAt: user.blockedAt?.toISOString() ?? null,
    blockedReason: user.blockedReason,
    invitationPending: user.passwordHash === PENDING_PASSWORD_HASH,
    advertiser: user.advertiser,
    ...counts,
  };
}
