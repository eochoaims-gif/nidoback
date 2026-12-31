import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, StreamableFile,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth, ApiBody, ApiConflictResponse, ApiConsumes, ApiCreatedResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Role } from '../../../generated/prisma/client';
import { memoryStorage } from 'multer';
import { ApiPaginatedResponse } from '../../../common/decorators/api-paginated-response.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { Paginated } from '../../../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user';
import { toAttachment } from '../../storage/file-response';
import type { DirectUploadDto } from '../../storage/files.service';
import { MAX_UPLOAD_BYTES } from '../../storage/upload-policies';
import { AdvertiserPropertyDto, PropertyMediaDto } from '../property.dto';
import { UpsertVirtualTourDto } from '../tours/dto/virtual-tour.dto';
import { VirtualToursService, type VirtualTourDto } from '../tours/virtual-tours.service';
import { ChangeStatusDto, MyPropertiesQueryDto } from './dto/property-input.dto';
import { AdvertiserPropertyInputDto, ReorderMediaContractDto, UploadMediaBodyDto, UploadMediaQueryDto } from './dto/advertiser-property-input.dto';
import { CompleteDirectUploadDto, StartDirectUploadDto } from './dto/direct-upload.dto';
import { VideoTextDto } from './dto/video-text.dto';
import { MyPropertiesService, type OwnerSummaryDto } from './my-properties.service';
import { ParsePropertyIdPipe } from '../../../common/pipes/parse-property-id.pipe';

const NOT_APPLICABLE = '`field_not_applicable`: `details.fields` no se admiten en ese tipo de inmueble (p. ej. habitaciones en un terreno).';
const NOT_EDITABLE = '`review_required` (`details.fields`), `property_not_editable` o `stale_property`.';

/**
 * Anuncios del anunciante autenticado (contrato `AdvertiserPropertiesService` del frontend).
 * Cada operación comprueba que el anuncio pertenece a la cuenta: uno ajeno responde 404 (evita IDOR).
 */
@ApiTags('advertiser-properties')
@ApiBearerAuth()
@Roles(Role.ADVERTISER)
@Controller('advertiser/properties')
export class MyPropertiesController {
  constructor(
    private readonly properties: MyPropertiesService,
    private readonly tours: VirtualToursService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Anuncios propios, con filtros por estado y texto.' })
  @ApiPaginatedResponse(AdvertiserPropertyDto)
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: MyPropertiesQueryDto): Promise<Paginated<AdvertiserPropertyDto>> {
    return this.properties.list(user.id, query);
  }

  @Get('summary')
  @ApiOperation({ summary: 'KPIs del dashboard: anuncios por estado, favoritos recibidos y cupo del plan.' })
  summary(@CurrentUser() user: AuthenticatedUser): Promise<OwnerSummaryDto> {
    return this.properties.summary(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Crea un borrador (los datos pueden estar incompletos).' })
  @ApiCreatedResponse({ type: AdvertiserPropertyDto })
  @ApiUnprocessableEntityResponse({ description: NOT_APPLICABLE })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: AdvertiserPropertyInputDto): Promise<AdvertiserPropertyDto> {
    return this.properties.create(user.id, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Anuncio propio completo.' })
  @ApiOkResponse({ type: AdvertiserPropertyDto })
  @ApiNotFoundResponse({ description: 'No existe o es de otra cuenta.' })
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string): Promise<AdvertiserPropertyDto> {
    return this.properties.findOne(user.id, id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Guarda los datos del anuncio (el asistente envía el formulario completo). Publicado o pausado: 409 review_required si cambian datos que exigen revisión.' })
  @ApiOkResponse({ type: AdvertiserPropertyDto })
  @ApiConflictResponse({ description: NOT_EDITABLE })
  @ApiUnprocessableEntityResponse({ description: NOT_APPLICABLE })
  replace(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: AdvertiserPropertyInputDto,
  ): Promise<AdvertiserPropertyDto> {
    return this.properties.update(user.id, id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Guarda solo los campos enviados (edición por pasos).' })
  @ApiOkResponse({ type: AdvertiserPropertyDto })
  @ApiConflictResponse({ description: NOT_EDITABLE })
  @ApiUnprocessableEntityResponse({ description: NOT_APPLICABLE })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: AdvertiserPropertyInputDto,
  ): Promise<AdvertiserPropertyDto> {
    return this.properties.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string): Promise<void> {
    return this.properties.remove(user.id, id);
  }

  @Post(':id/duplicate')
  @ApiOperation({ summary: 'Copia el anuncio y sus archivos como borrador.' })
  @ApiCreatedResponse({ type: AdvertiserPropertyDto })
  duplicate(@CurrentUser() user: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string): Promise<AdvertiserPropertyDto> {
    return this.properties.duplicate(user.id, id);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cambia el estado según la máquina de estados (draft → in_review, pausar, vendida…). Enviar a revisión: 403 con reason verification_required o email_verification_required.' })
  @ApiOkResponse({ type: AdvertiserPropertyDto })
  @ApiConflictResponse({ description: '`invalid_status_transition`, `property_expired` o `unchanged_since_rejection`.' })
  @ApiUnprocessableEntityResponse({ description: '`property_incomplete`: `details.issues` indica lo que falta según el tipo de inmueble.' })
  changeStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: ChangeStatusDto,
  ): Promise<AdvertiserPropertyDto> {
    return this.properties.changeStatus(user.id, id, dto.status);
  }

  // ───────── Medios ─────────

  @Post(':id/media')
  @ApiCreatedResponse({ type: PropertyMediaDto })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { kind: { type: 'string', enum: ['image', 'video', 'document'] }, title: { type: 'string', maxLength: 80, description: 'Solo vídeos.' }, description: { type: 'string', maxLength: 300, description: 'Solo vídeos.' }, file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @ApiUnprocessableEntityResponse({ description: '`media_limit_reached` o `media_text_not_supported`.' })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  addMedia(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Query() query: UploadMediaQueryDto,
    @Body() body: UploadMediaBodyDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<PropertyMediaDto> {
    const kind = body.kind ?? query.kind;
    if (!kind) throw new BadRequestException({ code: 'MEDIA_KIND_REQUIRED', message: 'Indique el tipo de archivo (kind).' });
    return this.properties.addMedia(user.id, id, kind, file, body);
  }

  @Post(':id/media/direct-upload')
  @ApiOperation({
    summary: 'Vídeos: pide una subida directa al proveedor (sin pasar por la API). 409 direct_upload_unavailable con almacenamiento local.',
    description:
      'El navegador envía el archivo como multipart/form-data a `upload.url` con todos los `upload.fields` y el campo `file`; ' +
      'después confirma con POST :id/media/direct-upload/complete { uploadToken }.',
  })
  startDirectUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: StartDirectUploadDto,
  ): Promise<DirectUploadDto> {
    return this.properties.startDirectUpload(user.id, id, dto);
  }

  @Post(':id/media/direct-upload/complete')
  @ApiOperation({ summary: 'Confirma una subida directa: comprueba tamaño y formato reales y añade el vídeo al anuncio.' })
  @ApiCreatedResponse({ type: PropertyMediaDto })
  completeDirectUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: CompleteDirectUploadDto,
  ): Promise<PropertyMediaDto> {
    return this.properties.completeDirectUpload(user.id, id, dto.uploadToken, dto);
  }

  @Put(':id/media/order')
  @ApiOperation({ summary: 'Ordena los archivos de un tipo.' })
  @ApiOkResponse({ type: [PropertyMediaDto] })
  reorderMedia(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: ReorderMediaContractDto,
  ): Promise<PropertyMediaDto[]> {
    return this.properties.reorderMedia(user.id, id, dto);
  }

  @Patch(':id/media/:mediaId')
  @ApiOperation({ summary: 'Cambia el título y la descripción de un vídeo. Lo que no se envía no cambia.' })
  @ApiOkResponse({ type: PropertyMediaDto })
  @ApiNotFoundResponse({ description: '`property_not_found` o `media_not_found`.' })
  @ApiConflictResponse({ description: NOT_EDITABLE })
  @ApiUnprocessableEntityResponse({ description: '`media_text_not_supported`: el archivo no es un vídeo.' })
  updateVideoText(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
    @Body() dto: VideoTextDto,
  ): Promise<PropertyMediaDto> {
    return this.properties.updateVideoText(user.id, id, mediaId, dto);
  }

  @Get(':id/media/:mediaId/file')
  @ApiOperation({ summary: 'Descarga un archivo del anuncio (incluidos documentos privados).' })
  async downloadMedia(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
  ): Promise<StreamableFile> {
    const { file, stream } = await this.properties.openMedia(user.id, id, mediaId);
    return toAttachment(stream, file);
  }

  @Delete(':id/media/:mediaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeMedia(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
  ): Promise<void> {
    return this.properties.removeMedia(user.id, id, mediaId);
  }

  // ───────── Recorrido virtual 360° ─────────

  @Get(':id/tour')
  async getTour(@CurrentUser() user: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string): Promise<VirtualTourDto | null> {
    await this.properties.assertOwner(user.id, id);
    return this.tours.findForProperty(id);
  }

  @Put(':id/tour')
  async upsertTour(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: UpsertVirtualTourDto,
  ): Promise<VirtualTourDto> {
    await this.properties.assertOwner(user.id, id);
    return this.tours.upsert(id, dto);
  }

  @Delete(':id/tour')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeTour(@CurrentUser() user: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string): Promise<void> {
    await this.properties.assertOwner(user.id, id);
    await this.tours.remove(id);
  }
}
