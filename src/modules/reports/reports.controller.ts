import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { Paginated } from '../../common/dto/pagination.dto';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { TrustedOriginGuard } from '../../common/guards/trusted-origin.guard';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { Role } from '../../generated/prisma/client';
import { CreatePropertyReportDto, ReportCasesQueryDto, ResolveReportCaseDto, type ReportCaseDetailDto, type ReportCaseDto } from './reports.dto';
import { ReportsService } from './reports.service';

@ApiTags('catalog')
@Public()
@Controller('properties')
export class PropertyReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post(':slug/reports')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 5, ttl: 60 * 60_000 } })
  @UseGuards(TrustedOriginGuard, OptionalJwtAuthGuard)
  @ApiOperation({
    summary: 'Denuncia un anuncio publicado, con o sin sesión (5 por hora).',
    description: 'Con sesión se avisa del resultado. Repetirla con la misma cuenta responde igual y no crea otra. 403 own_property si es propio.',
  })
  create(@Param('slug') slug: string, @Body() dto: CreatePropertyReportDto, @CurrentUser() user?: AuthenticatedUser): Promise<void> {
    return this.reports.create(slug, dto, user);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/property-reports')
export class AdminReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @ApiOperation({ summary: 'Casos de anuncios denunciados: uno por anuncio, con todas sus denuncias.' })
  list(@Query() query: ReportCasesQueryDto): Promise<Paginated<ReportCaseDto>> {
    return this.reports.list(query);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Casos pendientes y resueltos (para el contador del menú).' })
  stats(): Promise<{ open: number; resolved: number }> {
    return this.reports.stats();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Caso con cada denuncia y quién la hizo, si tenía sesión.' })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<ReportCaseDetailDto> {
    return this.reports.findOne(id);
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resuelve el caso y, con `suspend`, suspende el anuncio a la vez.',
    description: '409 report_case_resolved, stale_report_case, property_deleted o invalid_status_transition (el anuncio ya no está publicado: use `uphold`).',
  })
  resolve(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResolveReportCaseDto): Promise<ReportCaseDetailDto> {
    return this.reports.resolve(admin.id, id, dto);
  }
}
