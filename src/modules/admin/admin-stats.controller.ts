import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PropertyStatus, Role, VerificationStatus } from '../../generated/prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../prisma/prisma.service';

const countBy = <K extends string>(keys: K[], rows: { key: K; count: number }[]) =>
  Object.fromEntries(keys.map((key) => [key, rows.find((row) => row.key === key)?.count ?? 0])) as Record<K, number>;

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/stats')
export class AdminStatsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'Resumen del panel de administración.' })
  async overview() {
    const [properties, advertisers, users, favorites] = await Promise.all([
      this.prisma.property.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.advertiserProfile.groupBy({ by: ['verificationStatus'], _count: { _all: true } }),
      this.prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
      this.prisma.favorite.count(),
    ]);
    return {
      properties: countBy(Object.values(PropertyStatus), properties.map((row) => ({ key: row.status, count: row._count._all }))),
      advertisers: countBy(Object.values(VerificationStatus), advertisers.map((row) => ({ key: row.verificationStatus, count: row._count._all }))),
      users: countBy(Object.values(Role), users.map((row) => ({ key: row.role, count: row._count._all }))),
      favorites,
    };
  }
}
