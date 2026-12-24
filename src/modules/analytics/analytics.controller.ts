import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import type { Paginated } from '../../common/dto/pagination.dto';
import { Role } from '../../generated/prisma/client';
import { PerformanceQueryDto } from '../performance/dto/performance.dto';
import { AnalyticsPropertiesQueryDto, type AdminAnalyticsDto, type AnalyticsPropertyDto } from './analytics.dto';
import { AnalyticsService } from './analytics.service';

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get()
  @ApiOperation({ summary: 'Audiencia, actividad, revisión y ciudades de toda la plataforma en un periodo.' })
  overview(@Query() query: PerformanceQueryDto): Promise<AdminAnalyticsDto> {
    return this.analytics.overview(query.days);
  }

  @Get('properties')
  @ApiOperation({ summary: 'Rendimiento de los anuncios publicados alguna vez, de cualquier anunciante, ordenable y paginado.' })
  properties(@Query() query: AnalyticsPropertiesQueryDto): Promise<Paginated<AnalyticsPropertyDto>> {
    return this.analytics.properties(query);
  }
}
