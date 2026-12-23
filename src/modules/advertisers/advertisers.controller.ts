import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Put, Query,
  StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DocumentKind, Role } from '../../generated/prisma/client';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { Paginated } from '../../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { toAttachment } from '../storage/file-response';
import { UploadPolicies } from '../storage/upload-policies';
import {
  AdminAdvertisersFilterDto, AdminAdvertisersQueryDto, BulkAssignPlanDto, QuotaDto, ReviewVerificationDto, SelectPlanDto, UpdateAdvertiserDto, UploadDocumentQueryDto,
} from './dto/advertiser.dto';
import {
  AdvertisersService, type AdminAdvertiserDto, type AdminAdvertiserStatsDto, type AdvertiserStateDto, type BulkAssignPlanResultDto,
} from './advertisers.service';

const documentUpload = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: UploadPolicies.verificationDocument.maxBytes, files: 1 },
});

/** Onboarding y verificación del anunciante. Accesible también para USER (se convierte en anunciante). */
@ApiTags('advertiser')
@ApiBearerAuth()
@Controller('me/advertiser')
export class AdvertiserController {
  constructor(private readonly advertisers: AdvertisersService) {}

  @Get()
  getState(@CurrentUser() user: AuthenticatedUser): Promise<AdvertiserStateDto> {
    return this.advertisers.getState(user.id);
  }

  @Patch()
  @ApiOperation({ summary: 'Guarda el borrador (tipo, datos y declaración).' })
  update(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateAdvertiserDto): Promise<AdvertiserStateDto> {
    return this.advertisers.update(user.id, dto);
  }

  @Post('documents')
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @UseInterceptors(documentUpload)
  uploadDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: UploadDocumentQueryDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<AdvertiserStateDto> {
    return this.advertisers.uploadDocument(user.id, query.kind, file);
  }

  @Get('documents/:kind/file')
  async downloadDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('kind', new ParseEnumPipe(DocumentKind)) kind: DocumentKind,
  ): Promise<StreamableFile> {
    const { file, stream } = await this.advertisers.openDocument(user.id, kind);
    return toAttachment(stream, file);
  }

  @Delete('documents/:kind')
  removeDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('kind', new ParseEnumPipe(DocumentKind)) kind: DocumentKind,
  ): Promise<AdvertiserStateDto> {
    return this.advertisers.removeDocument(user.id, kind);
  }

  @Post('verification/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Envía la solicitud de verificación a revisión.' })
  submit(@CurrentUser() user: AuthenticatedUser): Promise<AdvertiserStateDto> {
    return this.advertisers.submit(user.id);
  }

  @Get('quota')
  @ApiOperation({ summary: 'Cupo de anuncios activos del plan: límite, usados y restantes.' })
  @ApiOkResponse({ type: QuotaDto })
  quota(@CurrentUser() user: AuthenticatedUser): Promise<QuotaDto> {
    return this.advertisers.quota(user.id);
  }

  @Put('plan')
  @ApiOperation({ summary: 'Selecciona un plan (sin cobro real).' })
  selectPlan(@CurrentUser() user: AuthenticatedUser, @Body() dto: SelectPlanDto): Promise<AdvertiserStateDto> {
    return this.advertisers.selectPlan(user.id, dto.planId);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/advertisers')
export class AdminAdvertisersController {
  constructor(private readonly advertisers: AdvertisersService) {}

  @Get()
  list(@Query() query: AdminAdvertisersQueryDto): Promise<Paginated<AdminAdvertiserDto>> {
    return this.advertisers.adminList(query);
  }

  // Antes de `:userId`.
  @Get('stats')
  @ApiOperation({ summary: 'Recuento de anunciantes por verificación, tipo y plan. Admite q, kind, plan y canton.' })
  stats(@Query() filter: AdminAdvertisersFilterDto): Promise<AdminAdvertiserStatsDto> {
    return this.advertisers.adminStats(filter);
  }

  @Post('bulk/plan')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Asigna un plan a hasta 100 anunciantes. Los que no lo admiten vuelven en `failed`.' })
  bulkPlan(@CurrentUser() admin: AuthenticatedUser, @Body() dto: BulkAssignPlanDto): Promise<BulkAssignPlanResultDto> {
    return this.advertisers.adminBulkAssignPlan(admin.id, dto.userIds, dto.planId);
  }

  @Get(':userId')
  findOne(@Param('userId', ParseUUIDPipe) userId: string): Promise<AdminAdvertiserDto> {
    return this.advertisers.adminFindOne(userId);
  }

  @Get(':userId/documents/:kind/file')
  async downloadDocument(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Param('kind', new ParseEnumPipe(DocumentKind)) kind: DocumentKind,
  ): Promise<StreamableFile> {
    const { file, stream } = await this.advertisers.adminOpenDocument(admin.id, userId, kind);
    return toAttachment(stream, file);
  }

  @Put(':userId/plan')
  @ApiOperation({ summary: 'Asigna o cambia el plan del anunciante (sin cobro). 409 plan_limit_exceeded si tiene más anuncios activos que el límite.' })
  assignPlan(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: SelectPlanDto,
  ): Promise<AdminAdvertiserDto> {
    return this.advertisers.adminAssignPlan(admin.id, userId, dto.planId);
  }

  @Post(':userId/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Aprueba, rechaza, pide cambios o suspende. Notifica al anunciante.' })
  review(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: ReviewVerificationDto,
  ): Promise<AdminAdvertiserDto> {
    return this.advertisers.review(admin.id, userId, dto);
  }
}
