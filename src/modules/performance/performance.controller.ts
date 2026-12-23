import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { TrustedOriginGuard } from '../../common/guards/trusted-origin.guard';
import { ParsePropertyIdPipe } from '../../common/pipes/parse-property-id.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { getRequestMeta } from '../../common/utils/request-meta';
import { Role } from '../../generated/prisma/client';
import { PerformanceQueryDto, PropertiesPerformanceQueryDto, PropertyEventDto } from './dto/performance.dto';
import { PerformanceRecorder } from './performance-recorder.service';
import { PerformanceService, type PerformanceOverviewDto, type PropertiesPerformanceDto, type PropertyPerformanceDto } from './performance.service';

@ApiTags('catalog')
@Public()
@Controller('properties')
export class PropertyEventsController {
  constructor(private readonly recorder: PerformanceRecorder) {}

  @Post(':slug/events')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseGuards(TrustedOriginGuard, OptionalJwtAuthGuard)
  @ApiOperation({
    summary: 'Registra una visita o un contacto en la ficha publicada.',
    description: 'Cuenta una vez por visitante, anuncio y día, sin cookies ni datos personales guardados. No cuenta al dueño, a administradores ni a bots.',
  })
  record(@Param('slug') slug: string, @Body() dto: PropertyEventDto, @Req() request: Request, @CurrentUser() user?: AuthenticatedUser): Promise<void> {
    return this.recorder.record(slug, dto.type, getRequestMeta(request), user);
  }
}

@ApiTags('advertiser-performance')
@ApiBearerAuth()
@Roles(Role.ADVERTISER)
@Controller('advertiser/performance')
export class PerformanceController {
  constructor(private readonly performance: PerformanceService) {}

  @Get()
  @ApiOperation({ summary: 'Rendimiento conjunto de los anuncios propios. `access` indica qué incluye el plan; pedir más responde 403 plan_feature_unavailable.' })
  overview(@CurrentUser() user: AuthenticatedUser, @Query() query: PerformanceQueryDto): Promise<PerformanceOverviewDto> {
    return this.performance.overview(user.id, query.days);
  }

  @Get('properties')
  @ApiOperation({ summary: 'Rendimiento de cada anuncio publicado alguna vez, ordenable y paginado.' })
  properties(@CurrentUser() user: AuthenticatedUser, @Query() query: PropertiesPerformanceQueryDto): Promise<PropertiesPerformanceDto> {
    return this.performance.properties(user.id, query);
  }

  @Get('properties/:id')
  @ApiOperation({ summary: 'Rendimiento de un anuncio propio, con evolución diaria por canal (planes business y enterprise).' })
  property(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Query() query: PerformanceQueryDto,
  ): Promise<PropertyPerformanceDto> {
    return this.performance.property(user.id, id, query.days);
  }
}
