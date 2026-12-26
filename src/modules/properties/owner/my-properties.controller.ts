import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, StreamableFile,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '../../../generated/prisma/client';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { Paginated } from '../../../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user';
import { toAttachment } from '../../storage/file-response';
import type { DirectUploadDto } from '../../storage/files.service';
import { MAX_UPLOAD_BYTES } from '../../storage/upload-policies';
import type { AdvertiserPropertyDto, PropertyMediaDto } from '../property.mapper';
import { UpsertVirtualTourDto } from '../tours/dto/virtual-tour.dto';
import { VirtualToursService, type VirtualTourDto } from '../tours/virtual-tours.service';
import { ChangeStatusDto, MyPropertiesQueryDto } from './dto/property-input.dto';
import { AdvertiserPropertyInputDto, ReorderMediaContractDto, UploadMediaBodyDto } from './dto/advertiser-property-input.dto';
import { CompleteDirectUploadDto, StartDirectUploadDto } from './dto/direct-upload.dto';
import { MyPropertiesService, type OwnerSummaryDto } from './my-properties.service';
import { ParsePropertyIdPipe } from '../../../common/pipes/parse-property-id.pipe';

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
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: AdvertiserPropertyInputDto): Promise<AdvertiserPropertyDto> {
    return this.properties.create(user.id, dto);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string): Promise<AdvertiserPropertyDto> {
    return this.properties.findOne(user.id, id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Guarda los datos del anuncio (el asistente envía el formulario completo). Publicado o pausado: 409 review_required si cambian datos que exigen revisión.' })
  replace(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: AdvertiserPropertyInputDto,
  ): Promise<AdvertiserPropertyDto> {
    return this.properties.update(user.id, id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Guarda solo los campos enviados (edición por pasos).' })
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
  duplicate(@CurrentUser() user: AuthenticatedUser, @Param('id', ParsePropertyIdPipe) id: string): Promise<AdvertiserPropertyDto> {
    return this.properties.duplicate(user.id, id);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cambia el estado según la máquina de estados (draft → in_review, pausar, vendida…). Enviar a revisión: 403 con reason verification_required o email_verification_required.' })
  changeStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: ChangeStatusDto,
  ): Promise<AdvertiserPropertyDto> {
    return this.properties.changeStatus(user.id, id, dto.status);
  }

  // ───────── Medios ─────────

  @Post(':id/media')
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { kind: { type: 'string', enum: ['image', 'video', 'document'] }, file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  addMedia(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Query() query: UploadMediaBodyDto,
    @Body() body: UploadMediaBodyDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<PropertyMediaDto> {
    const kind = body.kind ?? query.kind;
    if (!kind) throw new BadRequestException({ code: 'MEDIA_KIND_REQUIRED', message: 'Indique el tipo de archivo (kind).' });
    return this.properties.addMedia(user.id, id, kind, file);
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
  completeDirectUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: CompleteDirectUploadDto,
  ): Promise<PropertyMediaDto> {
    return this.properties.completeDirectUpload(user.id, id, dto.uploadToken);
  }

  @Put(':id/media/order')
  reorderMedia(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParsePropertyIdPipe) id: string,
    @Body() dto: ReorderMediaContractDto,
  ): Promise<PropertyMediaDto[]> {
    return this.properties.reorderMedia(user.id, id, dto);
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
