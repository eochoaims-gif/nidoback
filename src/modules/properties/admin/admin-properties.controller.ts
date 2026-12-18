import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '../../../generated/prisma/client';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { Paginated } from '../../../common/dto/pagination.dto';
import { AdminPropertiesQueryDto, ReviewPropertyDto, UpdateHighlightDto } from './admin-properties.dto';
import { AdminPropertiesService, type AdminPropertyDto } from './admin-properties.service';
import { ParsePropertyIdPipe } from '../../../common/pipes/parse-property-id.pipe';

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/properties')
export class AdminPropertiesController {
  constructor(private readonly properties: AdminPropertiesService) {}

  @Get()
  @ApiOperation({ summary: 'Listado para moderación (p. ej. ?status=in_review).' })
  list(@Query() query: AdminPropertiesQueryDto): Promise<Paginated<AdminPropertyDto>> {
    return this.properties.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParsePropertyIdPipe) id: string): Promise<AdminPropertyDto> {
    return this.properties.findOne(id);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Aprueba, rechaza o pide cambios. Notifica al anunciante.' })
  review(@Param('id', ParsePropertyIdPipe) id: string, @Body() dto: ReviewPropertyDto): Promise<AdminPropertyDto> {
    return this.properties.review(id, dto);
  }

  @Patch(':id/highlight')
  @ApiOperation({ summary: 'Marca un anuncio como destacado y/o define su distintivo.' })
  highlight(@Param('id', ParsePropertyIdPipe) id: string, @Body() dto: UpdateHighlightDto): Promise<AdminPropertyDto> {
    return this.properties.updateHighlight(id, dto);
  }
}
