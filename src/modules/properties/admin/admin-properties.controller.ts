import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, type StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '../../../generated/prisma/client';
import { ApiPaginatedResponse } from '../../../common/decorators/api-paginated-response.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { Paginated } from '../../../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user';
import {
  AdminPropertiesQueryDto, BulkActionDto, BulkPreviewDto, ChangeAdminStatusDto, CheckPropertyDto, ReviewPropertyDto, UpdateHighlightDto,
} from './admin-properties.dto';
import {
  AdminPropertyDto, AdminPropertyListItemDto, AdminPropertyStatsDto, BulkPreviewResultDto, BulkResultDto, PropertyHistoryItemDto,
} from './admin-properties-response.dto';
import { AdminPropertiesService } from './admin-properties.service';
import { toAttachment } from '../../storage/file-response';
import { ParsePropertyIdPipe } from '../../../common/pipes/parse-property-id.pipe';

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/properties')
export class AdminPropertiesController {
  constructor(private readonly properties: AdminPropertiesService) {}

  @Get()
  @ApiOperation({ summary: 'Listado de administración con filtros, orden y hasta 100 por página. 400 invalid_range.' })
  @ApiPaginatedResponse(AdminPropertyListItemDto)
  list(@Query() query: AdminPropertiesQueryDto): Promise<Paginated<AdminPropertyListItemDto>> {
    return this.properties.list(query);
  }

  // Antes de `:id`: si no, «stats» se interpretaría como un identificador.
  @Get('stats')
  @ApiOperation({ summary: 'Total de anuncios y recuento por estado (sin filtros).' })
  @ApiOkResponse({ type: AdminPropertyStatsDto })
  stats(): Promise<AdminPropertyStatsDto> {
    return this.properties.stats();
  }

  @Post('bulk/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cuántos anuncios abarca la selección y cuántos admiten la acción. No modifica nada.' })
  @ApiOkResponse({ type: BulkPreviewResultDto })
  previewBulk(@Body() dto: BulkPreviewDto): Promise<BulkPreviewResultDto> {
    return this.properties.previewBulk(dto);
  }

  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Aplica la acción anuncio por anuncio (máx. 500). 409 bulk_scope_changed; 400 bulk_too_large.' })
  @ApiOkResponse({ type: BulkResultDto })
  runBulk(@CurrentUser() admin: AuthenticatedUser, @Body() dto: BulkActionDto): Promise<BulkResultDto> {
    return this.properties.runBulk(admin.id, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Anuncio completo con los datos de su anunciante.' })
  @ApiOkResponse({ type: AdminPropertyDto })
  @ApiNotFoundResponse({ description: '`property_not_found`.' })
  findOne(@Param('id', ParsePropertyIdPipe) id: string): Promise<AdminPropertyDto> {
    return this.properties.findOne(id);
  }

  @Get(':id/media/:mediaId/file')
  @ApiOperation({ summary: 'Descarga un archivo del anuncio, incluidos los documentos privados (el acceso queda en la auditoría).' })
  async downloadMedia(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
  ): Promise<StreamableFile> {
    const { file, stream } = await this.properties.openMedia(admin.id, id, mediaId);
    return toAttachment(stream, file);
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'Historial de estados, más reciente primero (máx. 100).' })
  @ApiOkResponse({ type: [PropertyHistoryItemDto] })
  history(@Param('id', ParsePropertyIdPipe) id: string): Promise<PropertyHistoryItemDto[]> {
    return this.properties.history(id);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Aprueba, rechaza o pide cambios. Notifica al anunciante. 409 stale_property.' })
  @ApiOkResponse({ type: AdminPropertyDto })
  @ApiConflictResponse({ description: '`stale_property` o `invalid_status_transition`.' })
  review(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string, @Body() dto: ReviewPropertyDto): Promise<AdminPropertyDto> {
    return this.properties.review(admin.id, id, dto);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '`pause` detiene un anuncio publicado (pasa a `suspended`); `reactivate` lo vuelve a publicar. Notifica al anunciante. 409 stale_property, owner_not_active, edited_since_suspension.' })
  @ApiOkResponse({ type: AdminPropertyDto })
  @ApiConflictResponse({ description: '`stale_property`, `invalid_status_transition`, `owner_not_active` o `edited_since_suspension`.' })
  changeStatus(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string, @Body() dto: ChangeAdminStatusDto): Promise<AdminPropertyDto> {
    return this.properties.changeStatus(admin.id, id, dto);
  }

  @Post(':id/check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Da por comprobados los cambios de contacto o de precio. El precio actual pasa a ser la referencia.' })
  @ApiOkResponse({ type: AdminPropertyDto })
  @ApiConflictResponse({ description: '`stale_property` o `nothing_to_check`.' })
  check(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string, @Body() dto: CheckPropertyDto): Promise<AdminPropertyDto> {
    return this.properties.check(admin.id, id, dto);
  }

  @Patch(':id/highlight')
  @ApiOperation({ summary: 'Marca un anuncio como destacado y/o define su distintivo.' })
  @ApiOkResponse({ type: AdminPropertyDto })
  highlight(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string, @Body() dto: UpdateHighlightDto): Promise<AdminPropertyDto> {
    return this.properties.updateHighlight(admin.id, id, dto);
  }
}
