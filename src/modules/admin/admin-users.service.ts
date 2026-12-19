import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PropertyStatus, Role } from '../../generated/prisma/client';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { SecurityEvents } from '../../common/security/security-events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountService } from '../auth/account.service';
import { TokenService } from '../auth/token.service';
import type { AdminUserDto, AdminUsersQueryDto } from './dto/admin-users.dto';

const userSelect = {
  id: true, email: true, name: true, role: true, phone: true, createdAt: true, blockedAt: true, blockedReason: true,
  advertiser: { select: { verificationStatus: true, planId: true } },
  _count: { select: { properties: true } },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

/** Gestión de cuentas por un administrador: listado, bloqueo y borrado. Nunca actúa sobre otro administrador. */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly accounts: AccountService,
    private readonly security: SecurityEvents,
  ) {}

  async list(query: AdminUsersQueryDto): Promise<Paginated<AdminUserDto>> {
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { role: query.role } : {}),
      ...(query.status === 'blocked' ? { blockedAt: { not: null } } : query.status === 'active' ? { blockedAt: null } : {}),
      ...(query.q
        ? { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { email: { contains: query.q, mode: 'insensitive' } }] }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: userSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginate(rows.map(toAdminUserDto), total, query.page, query.pageSize);
  }

  /**
   * Bloquea la cuenta: no puede iniciar sesión ni renovarla, sus sesiones abiertas se cierran al instante
   * y sus anuncios publicados pasan a pausados. Repetirlo sobre una cuenta ya bloqueada actualiza el motivo.
   */
  async block(adminId: string, userId: string, reason: string): Promise<AdminUserDto> {
    await this.assertManageable(userId);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { blockedAt: new Date(), blockedReason: reason, tokenVersion: { increment: 1 } } }),
      this.prisma.property.updateMany({ where: { ownerId: userId, status: PropertyStatus.published }, data: { status: PropertyStatus.paused } }),
    ]);
    await this.tokens.revokeAllForUser(userId);
    this.security.record('account_blocked', { userId, detail: `admin=${adminId} reason=${reason}` });
    return this.findOne(userId);
  }

  /** Levanta el bloqueo. Los anuncios siguen pausados: los vuelve a publicar el anunciante. */
  async unblock(adminId: string, userId: string, reason: string): Promise<AdminUserDto> {
    await this.assertManageable(userId);
    await this.prisma.user.update({ where: { id: userId }, data: { blockedAt: null, blockedReason: null } });
    this.security.record('account_unblocked', { userId, detail: `admin=${adminId} reason=${reason}` });
    return this.findOne(userId);
  }

  remove(adminId: string, userId: string, reason: string): Promise<void> {
    return this.accounts.deleteByAdmin(adminId, userId, reason);
  }

  private async findOne(userId: string): Promise<AdminUserDto> {
    return toAdminUserDto(await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: userSelect }));
  }

  private async assertManageable(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'Usuario no encontrado.' });
    if (user.role === Role.ADMIN) {
      throw new ForbiddenException({ code: 'ADMIN_ACCOUNT', message: 'No se puede actuar sobre una cuenta de administrador.' });
    }
  }
}

function toAdminUserDto(user: UserRow): AdminUserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    phone: user.phone,
    createdAt: user.createdAt.toISOString(),
    blockedAt: user.blockedAt?.toISOString() ?? null,
    blockedReason: user.blockedReason,
    advertiser: user.advertiser,
    propertiesCount: user._count.properties,
  };
}
