import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { Trim } from '../../common/utils/transformers';
import { AdvertiserKind, type Service, ServiceKind } from '../../generated/prisma/client';

export class ServiceTextDto {
  @ApiProperty({ maxLength: 60 }) @Trim() @IsString() @MinLength(1) @MaxLength(60) name!: string;
  @ApiProperty({ maxLength: 300 }) @Trim() @IsString() @MaxLength(300) description!: string;
}

/** Textos por idioma: `es` obligatorio; los idiomas que falten se muestran en español. */
export class ServiceContentDto {
  @ApiProperty({ type: ServiceTextDto }) @IsDefined() @ValidateNested() @Type(() => ServiceTextDto) es!: ServiceTextDto;
  @ApiPropertyOptional({ type: ServiceTextDto }) @IsOptional() @ValidateNested() @Type(() => ServiceTextDto) en?: ServiceTextDto;
  @ApiPropertyOptional({ type: ServiceTextDto }) @IsOptional() @ValidateNested() @Type(() => ServiceTextDto) 'de-CH'?: ServiceTextDto;
  @ApiPropertyOptional({ type: ServiceTextDto }) @IsOptional() @ValidateNested() @Type(() => ServiceTextDto) fr?: ServiceTextDto;
  @ApiPropertyOptional({ type: ServiceTextDto }) @IsOptional() @ValidateNested() @Type(() => ServiceTextDto) it?: ServiceTextDto;
}

const isNotNull = (_dto: unknown, value: unknown) => value !== null;
const isPresent = (_dto: unknown, value: unknown) => value !== undefined;

/** Campos que se pueden cambiar. `null` en precio o duración = sin definir (solo con el servicio inactivo). */
export class UpdateServiceDto {
  @ApiPropertyOptional({ type: ServiceContentDto })
  @ValidateIf(isPresent)
  @IsDefined()
  @ValidateNested()
  @Type(() => ServiceContentDto)
  content?: ServiceContentDto;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: 100_000 })
  @IsOptional() @ValidateIf(isNotNull) @IsInt() @Min(1) @Max(100_000)
  priceCHF?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: 3650, description: 'Mínimo 7 en `listing_renewal`.' })
  @IsOptional() @ValidateIf(isNotNull) @IsInt() @Min(1) @Max(3650)
  durationDays?: number | null;

  @ApiPropertyOptional({ enum: AdvertiserKind, isArray: true, description: 'Vacío = todos.' })
  @ValidateIf(isPresent) @IsArray() @ArrayUnique() @IsIn(Object.values(AdvertiserKind), { each: true })
  advertiserKinds?: AdvertiserKind[];

  @ApiPropertyOptional({ type: [String], description: 'Vacío = todos los planes.' })
  @ValidateIf(isPresent) @IsArray() @ArrayMaxSize(50) @ArrayUnique() @IsString({ each: true }) @MaxLength(40, { each: true })
  planIds?: string[];

  @ApiPropertyOptional() @ValidateIf(isPresent) @IsBoolean() active?: boolean;
  @ApiPropertyOptional() @ValidateIf(isPresent) @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}

export class CreateServiceDto extends OmitType(UpdateServiceDto, ['content']) {
  @ApiProperty({ example: 'featured-30', description: 'Slug, inmutable: a-z, 0-9 y guiones; 3–31 caracteres.' })
  @IsString()
  @Matches(/^[a-z][a-z0-9-]{2,30}$/, { message: 'id debe ser un slug: minúsculas, números y guiones (3–31 caracteres).' })
  id!: string;

  @ApiProperty({ enum: ServiceKind }) @IsIn(Object.values(ServiceKind)) kind!: ServiceKind;

  @ApiProperty({ type: ServiceContentDto }) @IsDefined() @ValidateNested() @Type(() => ServiceContentDto)
  content!: ServiceContentDto;
}

/** Servicio activo, tal como se ofrece. */
export interface ServiceDto {
  id: string;
  kind: ServiceKind;
  priceCHF: number;
  durationDays: number;
  requiresProperty: boolean;
  advertiserKinds: AdvertiserKind[];
  planIds: string[];
  content: ServiceContentDto;
  sortOrder: number;
}

export interface AdminServiceDto extends Omit<ServiceDto, 'priceCHF' | 'durationDays'> {
  priceCHF: number | null;
  durationDays: number | null;
  active: boolean;
  ordersCount: number;
  createdAt: string;
  updatedAt: string;
}

export type SellableService = Service & { priceCHF: number; durationDays: number };

export const requiresProperty = (kind: ServiceKind): boolean => kind !== ServiceKind.extra_listing;

export function toServiceDto(service: SellableService): ServiceDto {
  return { ...baseDto(service), priceCHF: service.priceCHF, durationDays: service.durationDays };
}

export function toAdminServiceDto(service: Service & { _count: { orders: number } }): AdminServiceDto {
  return {
    ...baseDto(service),
    priceCHF: service.priceCHF,
    durationDays: service.durationDays,
    active: service.active,
    ordersCount: service._count.orders,
    createdAt: service.createdAt.toISOString(),
    updatedAt: service.updatedAt.toISOString(),
  };
}

function baseDto(service: Service) {
  return {
    id: service.id,
    kind: service.kind,
    requiresProperty: requiresProperty(service.kind),
    advertiserKinds: service.advertiserKinds,
    planIds: service.planIds,
    content: service.content as unknown as ServiceContentDto,
    sortOrder: service.sortOrder,
  };
}
