import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { applyDecorators } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, IsUUID,
  Matches, Max, MaxLength, Min, MinLength, ValidateBy, ValidateIf, ValidateNested, isISO8601,
} from 'class-validator';
import { AdvertiserKind, Operation, PropertyStatus, PropertyType, VerificationStatus } from '../../../generated/prisma/client';
import type { PropertyAdminStatusAction, PropertyReviewDecision } from '../../../common/events/domain-events';
import { LEGACY_PROPERTY_ID } from '../../../common/pipes/parse-property-id.pipe';
import { MAX_PAGE } from '../../../common/dto/pagination.dto';
import { CsvToArray, StrictQueryBoolean, Trim } from '../../../common/utils/transformers';

const INT4_MAX = 2_147_483_647;

/** Límites de las acciones masivas (contrato, sección 5.4). */
export const BULK_MAX_IDS = 100;
export const BULK_MAX_ITEMS = 500;
export const BULK_MAX_EXCLUDED = 500;

export const ADMIN_PROPERTY_SORT_FIELDS = ['updatedAt', 'createdAt', 'publishedAt', 'expiresAt', 'price', 'title'] as const;
export type AdminPropertySortField = (typeof ADMIN_PROPERTY_SORT_FIELDS)[number];

const CsvEnum = (values: Record<string, string>) =>
  applyDecorators(
    ApiPropertyOptional({ type: String, description: `CSV de: ${Object.values(values).join(', ')}.` }),
    IsOptional(), CsvToArray(), IsArray(), IsIn(Object.values(values), { each: true }),
  );
const Text = (max: number, description?: string) =>
  applyDecorators(ApiPropertyOptional({ type: String, maxLength: max, description }), IsOptional(), Trim(), IsString(), MaxLength(max));
const Int = (max = INT4_MAX) =>
  applyDecorators(ApiPropertyOptional({ type: Number, minimum: 0 }), IsOptional(), Type(() => Number), IsInt(), Min(0), Max(max));
const DateText = (description?: string) =>
  applyDecorators(
    ApiPropertyOptional({ type: String, example: '2026-12-31', description: description ?? 'Inclusivo. Un día sin hora se interpreta en hora suiza.' }),
    IsOptional(), IsISO8601({ strict: true }),
  );
const Flag = (description?: string) =>
  applyDecorators(ApiPropertyOptional({ enum: ['true', 'false'], description }), IsOptional(), StrictQueryBoolean(), IsBoolean());

/** Filtros del listado; también definen el alcance de una acción masiva (`selection.filter`). */
export class AdminPropertiesFilterDto {
  @Text(80, 'Título, ubicación, código postal, slug, id exacto, o nombre, correo o empresa del anunciante.') q?: string;
  @CsvEnum(PropertyStatus) status?: PropertyStatus[];
  @CsvEnum(Operation) operation?: Operation[];
  @CsvEnum(PropertyType) propertyType?: PropertyType[];
  @Text(80, 'Igualdad sin distinguir mayúsculas.') city?: string;
  @Text(10, 'Prefijo.') postalCode?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() ownerId?: string;
  @CsvEnum(AdvertiserKind) advertiserKind?: AdvertiserKind[];
  @CsvEnum(VerificationStatus) verificationStatus?: VerificationStatus[];
  @Text(40) planId?: string;
  @Flag() featured?: boolean;
  @Flag('`false` = anuncios sin fotos.') hasImages?: boolean;
  @Flag('`true` = con cambios de contacto o de precio por comprobar.') pendingCheck?: boolean;
  @Int() minPrice?: number;
  @Int() maxPrice?: number;
  @Int(50) minBedrooms?: number;
  @Int(50) maxBedrooms?: number;
  @Int() minArea?: number;
  @Int() maxArea?: number;
  @DateText() createdFrom?: string;
  @DateText() createdTo?: string;
  @DateText() publishedFrom?: string;
  @DateText() publishedTo?: string;
  @DateText('Sin actualizar desde antes de esta fecha.') updatedBefore?: string;
  @DateText('Con vencimiento hasta esta fecha, inclusive.') expiresBefore?: string;
}

export class AdminPropertiesQueryDto extends AdminPropertiesFilterDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(MAX_PAGE)
  page = 1;

  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  pageSize = 25;

  @ApiPropertyOptional({ enum: ADMIN_PROPERTY_SORT_FIELDS, default: 'updatedAt' })
  @IsOptional() @IsIn(ADMIN_PROPERTY_SORT_FIELDS)
  sortBy: AdminPropertySortField = 'updatedAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional() @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}

const ExpectedUpdatedAt = () =>
  applyDecorators(
    ApiPropertyOptional({ type: String, format: 'date-time', description: '`updatedAt` que se está viendo. Si ya cambió: 409 stale_property.' }),
    IsOptional(), IsISO8601({ strict: true }),
  );

export class ReviewPropertyDto {
  @ApiProperty({ enum: ['approve', 'reject', 'request_changes'] })
  @IsIn(['approve', 'reject', 'request_changes'])
  decision!: PropertyReviewDecision;

  @ApiPropertyOptional({ description: 'Obligatoria al rechazar o pedir cambios. Visible para el anunciante.' })
  @ValidateIf((dto: ReviewPropertyDto) => dto.decision !== 'approve')
  @Trim()
  @IsString()
  @MaxLength(600)
  note?: string;

  @ExpectedUpdatedAt() expectedUpdatedAt?: string;
}

export class ChangeAdminStatusDto {
  @ApiProperty({ enum: ['pause', 'reactivate'] })
  @IsIn(['pause', 'reactivate'])
  action!: PropertyAdminStatusAction;

  @ApiPropertyOptional({ description: 'Obligatoria al pausar. Visible para el anunciante.' })
  @ValidateIf((dto: ChangeAdminStatusDto) => dto.action === 'pause' || dto.note !== undefined)
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(600)
  note?: string;

  @ExpectedUpdatedAt() expectedUpdatedAt?: string;
}

export class CheckPropertyDto {
  @ExpectedUpdatedAt() expectedUpdatedAt?: string;
}

export class UpdateHighlightDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() featured?: boolean;

  @ApiPropertyOptional({ nullable: true, example: 'Selección Nido' })
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @Trim()
  @IsString()
  @MaxLength(40)
  badge?: string | null;
}

export type AdminPropertyAction = PropertyReviewDecision | PropertyAdminStatusAction;
export const ADMIN_PROPERTY_ACTIONS: readonly AdminPropertyAction[] = ['approve', 'reject', 'request_changes', 'pause', 'reactivate'];
const NOTE_REQUIRED: readonly AdminPropertyAction[] = ['reject', 'request_changes', 'pause'];

const PropertyIds = (max: number) =>
  applyDecorators(IsArray(), ArrayMaxSize(max), ArrayUnique(), Matches(LEGACY_PROPERTY_ID, { each: true }));

/** `{ [id]: fecha ISO }`, como máximo un id por anuncio seleccionable. */
const IsVersionMap = () =>
  ValidateBy({
    name: 'isVersionMap',
    validator: {
      validate: (value: unknown) => {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
        const entries = Object.entries(value);
        return entries.length <= BULK_MAX_ITEMS && entries.every(([id, date]) => LEGACY_PROPERTY_ID.test(id) && isISO8601(date, { strict: true }));
      },
      defaultMessage: () => 'versions debe asociar cada id con una fecha ISO 8601.',
    },
  });

export class BulkSelectionDto {
  @ApiProperty({ enum: ['ids', 'filter'] })
  @IsIn(['ids', 'filter'])
  mode!: 'ids' | 'filter';

  @ApiPropertyOptional({ type: [String], maxItems: BULK_MAX_IDS, description: 'Obligatorio con `mode: ids`.' })
  @ValidateIf((dto: BulkSelectionDto) => dto.mode === 'ids')
  @PropertyIds(BULK_MAX_IDS)
  @ArrayMinSize(1)
  ids?: string[];

  @ApiPropertyOptional({ type: () => AdminPropertiesFilterDto, description: 'Obligatorio con `mode: filter`: mismo formato que la query del listado.' })
  @ValidateIf((dto: BulkSelectionDto) => dto.mode === 'filter')
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => AdminPropertiesFilterDto)
  filter?: AdminPropertiesFilterDto;

  @ApiPropertyOptional({ type: [String], maxItems: BULK_MAX_EXCLUDED })
  @IsOptional()
  @PropertyIds(BULK_MAX_EXCLUDED)
  excludeIds?: string[];
}

export class BulkPreviewDto {
  @ApiProperty({ enum: ADMIN_PROPERTY_ACTIONS })
  @IsIn(ADMIN_PROPERTY_ACTIONS)
  action!: AdminPropertyAction;

  /** En la vista previa la nota es opcional: aún puede no haberse escrito. */
  @ApiPropertyOptional() @IsOptional() @Trim() @IsString() @MaxLength(600) note?: string;

  @ApiProperty({ type: () => BulkSelectionDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => BulkSelectionDto)
  selection!: BulkSelectionDto;

  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @IsInt() @Min(0) expectedCount?: number;
}

export class BulkActionDto {
  @ApiProperty({ enum: ADMIN_PROPERTY_ACTIONS })
  @IsIn(ADMIN_PROPERTY_ACTIONS)
  action!: AdminPropertyAction;

  @ApiPropertyOptional({ description: 'Obligatoria al rechazar, pedir cambios o pausar.' })
  @ValidateIf((dto: BulkActionDto) => NOTE_REQUIRED.includes(dto.action) || dto.note !== undefined)
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(600)
  note?: string;

  @ApiProperty({ type: () => BulkSelectionDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => BulkSelectionDto)
  selection!: BulkSelectionDto;

  @ApiPropertyOptional({ minimum: 0, description: 'Obligatorio con `mode: filter`: `matched` de la vista previa.' })
  @ValidateIf((dto: BulkActionDto) => dto.selection?.mode === 'filter' || dto.expectedCount !== undefined)
  @IsInt()
  @Min(0)
  expectedCount?: number;

  @ApiPropertyOptional({
    type: 'object', additionalProperties: { type: 'string', format: 'date-time' },
    description: 'id → `updatedAt` que vio el administrador. Los que cambiaron van a `skipped` con `stale_property`; un id ausente no se comprueba.',
  })
  @IsOptional()
  @IsVersionMap()
  versions?: Record<string, string>;

  @ApiPropertyOptional({ type: String, format: 'date-time', description: '`asOf` de la vista previa. Los anuncios cambiados después van a `skipped` con `stale_property`.' })
  @IsOptional()
  @IsISO8601({ strict: true })
  asOf?: string;
}
