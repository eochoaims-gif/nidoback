import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { rangeEnd, rangeStart } from '../../common/utils/date-range';
import { Role, type Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminSecurityEventsQueryDto, type AdminSecurityEventDto } from './dto/admin-security-events.dto';

/** Consulta del registro de auditoría. Solo lectura: no hay rutas para modificarlo ni borrarlo. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/security-events')
export class AdminSecurityEventsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'Registro de auditoría de seguridad, del más reciente al más antiguo (se conserva 365 días).' })
  async list(@Query() query: AdminSecurityEventsQueryDto): Promise<Paginated<AdminSecurityEventDto>> {
    const where: Prisma.SecurityAuditLogWhereInput = {
      ...(query.event?.length ? { event: { in: query.event } } : {}),
      ...(query.userId ? { OR: [{ userId: query.userId }, { actorId: query.userId }] } : {}),
      AND: [
        ...(query.from ? [{ createdAt: { gte: rangeStart(query.from) } }] : []),
        ...(query.to ? [{ createdAt: rangeEnd(query.to) }] : []),
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.securityAuditLog.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize,
      }),
      this.prisma.securityAuditLog.count({ where }),
    ]);
    return paginate(rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })), total, query.page, query.pageSize);
  }
}
