import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { AdvertiserKind, DocumentKind, VerificationStatus } from '../../../generated/prisma/client';
import { AdminPageQueryDto } from '../../../common/dto/pagination.dto';
import type { VerificationReviewDecision } from '../../../common/events/domain-events';
import { CsvToArray, Trim } from '../../../common/utils/transformers';
import { IsArray } from 'class-validator';

const field = () => (target: object, key: string) => {
  ApiPropertyOptional()(target, key);
  IsOptional()(target, key);
  Trim()(target, key);
  IsString()(target, key);
  MaxLength(250)(target, key);
};

export class AdvertiserFieldsDto {
  @field() legalName?: string;
  @field() contactEmail?: string;
  @field() phone?: string;
  @field() canton?: string;
  @field() companyName?: string;
  @field() companyUid?: string;
  @field() website?: string;
  @field() representativeName?: string;
  @field() representativeRole?: string;
}

/** Guarda el borrador de onboarding (equivale a `writeAdvertiserDemo`). */
export class UpdateAdvertiserDto {
  @ApiPropertyOptional({ enum: AdvertiserKind, nullable: true })
  @IsOptional()
  @IsIn(Object.values(AdvertiserKind))
  kind?: AdvertiserKind | null;

  @ApiPropertyOptional({ type: AdvertiserFieldsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AdvertiserFieldsDto)
  fields?: AdvertiserFieldsDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  acceptedDeclaration?: boolean;
}

export class UploadDocumentQueryDto {
  @ApiProperty({ enum: DocumentKind })
  @IsIn(Object.values(DocumentKind))
  kind!: DocumentKind;
}

/** Cupo de anuncios activos (en revisión, publicados o pausados) frente al límite del plan. */
export class QuotaDto {
  @ApiProperty({ nullable: true, type: String, example: 'starter' }) planId!: string | null;
  @ApiProperty({ description: 'false si el plan fue desactivado: no se pueden enviar anuncios a revisión.' }) planActive!: boolean;
  @ApiProperty({ description: 'maxActiveListings del plan más las plazas adicionales compradas (0 sin plan).' }) limit!: number;
  @ApiProperty() used!: number;
  @ApiProperty() remaining!: number;
}

export class SelectPlanDto {
  @ApiProperty({ example: 'starter' })
  @IsString()
  @MaxLength(40)
  planId!: string;
}

export const ADMIN_ADVERTISER_SORT_FIELDS = ['submittedAt', 'updatedAt', 'createdAt', 'name', 'propertiesCount'] as const;
export type AdminAdvertiserSortField = (typeof ADMIN_ADVERTISER_SORT_FIELDS)[number];
/** Valor de `plan` para los anunciantes que no han elegido ninguno. */
export const WITHOUT_PLAN = 'none';

const CsvOf = (values: Record<string, string>) =>
  applyDecorators(
    ApiPropertyOptional({ type: String, description: `CSV de: ${Object.values(values).join(', ')}.` }),
    IsOptional(), CsvToArray(), IsArray(), IsIn(Object.values(values), { each: true }),
  );
const CsvText = (max: number, description: string) =>
  applyDecorators(
    ApiPropertyOptional({ type: String, description }),
    IsOptional(), CsvToArray(), IsArray(), ArrayMaxSize(50), IsString({ each: true }), MaxLength(max, { each: true }),
  );

/** Filtros comunes al listado y a sus recuentos (`/stats`). */
export class AdminAdvertisersFilterDto {
  @ApiPropertyOptional({ description: 'Busca por nombre, correo, empresa o UID.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  q?: string;

  @CsvOf(AdvertiserKind) kind?: AdvertiserKind[];
  @CsvText(40, 'CSV de ids de plan; `none` = sin plan.') plan?: string[];
  @CsvText(80, 'CSV de cantones, tal como se guardan en el perfil.') canton?: string[];
}

export class AdminAdvertisersQueryDto extends IntersectionType(AdminPageQueryDto, AdminAdvertisersFilterDto) {
  @CsvOf(VerificationStatus) status?: VerificationStatus[];

  @ApiPropertyOptional({ enum: ADMIN_ADVERTISER_SORT_FIELDS, default: 'submittedAt' })
  @IsOptional()
  @IsIn(ADMIN_ADVERTISER_SORT_FIELDS)
  sortBy: AdminAdvertiserSortField = 'submittedAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'asc';
}

export class BulkAssignPlanDto {
  @ApiProperty({ type: [String], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  userIds!: string[];

  @ApiProperty({ example: 'starter' })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  planId!: string;
}

export class ReviewVerificationDto {
  @ApiProperty({ enum: ['approve', 'reject', 'request_changes', 'suspend'] })
  @IsIn(['approve', 'reject', 'request_changes', 'suspend'])
  decision!: VerificationReviewDecision;

  @ApiPropertyOptional({ description: 'Observación visible para el anunciante (obligatoria salvo al aprobar).' })
  @ValidateIf((dto: ReviewVerificationDto) => dto.decision !== 'approve')
  @Trim()
  @IsString()
  @MaxLength(600)
  feedback?: string;
}
