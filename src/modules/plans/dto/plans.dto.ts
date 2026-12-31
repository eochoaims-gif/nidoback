import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { PlanMode, type Plan } from '../../../generated/prisma/client';
import { MAX_VIDEOS_PER_LISTING } from '../../properties/domain/media-limits';
import { Trim } from '../../../common/utils/transformers';

const FEATURE_KEYS = ['feature1', 'feature2', 'feature3', 'feature4', 'feature5'] as const;

/** Textos de un plan en un idioma. */
export class PlanLocaleContentDto {
  @ApiProperty({ maxLength: 60 }) @Trim() @IsString() @MinLength(1) @MaxLength(60) name!: string;
  @ApiProperty({ maxLength: 300 }) @Trim() @IsString() @MaxLength(300) description!: string;
  @ApiProperty({ type: [String], maxItems: 12 })
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(120, { each: true })
  features!: string[];
}

/** Textos por idioma: `es` obligatorio; los idiomas que falten se muestran en español. */
export class PlanContentDto {
  @ApiProperty({ type: PlanLocaleContentDto }) @IsDefined() @ValidateNested() @Type(() => PlanLocaleContentDto) es!: PlanLocaleContentDto;
  @ApiPropertyOptional({ type: PlanLocaleContentDto }) @IsOptional() @ValidateNested() @Type(() => PlanLocaleContentDto) en?: PlanLocaleContentDto;
  @ApiPropertyOptional({ type: PlanLocaleContentDto }) @IsOptional() @ValidateNested() @Type(() => PlanLocaleContentDto) 'de-CH'?: PlanLocaleContentDto;
  @ApiPropertyOptional({ type: PlanLocaleContentDto }) @IsOptional() @ValidateNested() @Type(() => PlanLocaleContentDto) fr?: PlanLocaleContentDto;
  @ApiPropertyOptional({ type: PlanLocaleContentDto }) @IsOptional() @ValidateNested() @Type(() => PlanLocaleContentDto) it?: PlanLocaleContentDto;
}

/** Mismo contrato que `EditablePricingPlan` del frontend. */
export class PlanDto {
  @ApiProperty({ example: 'starter' }) id!: string;
  @ApiProperty() priceCHF!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Precio anual (solo mode=monthly). null = sin opción anual.' })
  yearlyPriceCHF!: number | null;
  @ApiProperty() maxActiveListings!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Vídeos por anuncio. `null` = el máximo general (3); `0` = sin vídeos. Bajarlo no borra los que ya hay.' }) videosPerListing!: number | null;
  @ApiProperty({ enum: PlanMode }) mode!: PlanMode;
  @ApiProperty({ nullable: true, type: Number }) durationDays!: number | null;
  @ApiProperty() featured!: boolean;
  @ApiProperty() active!: boolean;
  @ApiProperty({ type: [String] }) featureKeys!: string[];
  @ApiProperty({ description: 'Orden de presentación (ascendente).' }) sortOrder!: number;
  @ApiProperty({ description: 'Plan del catálogo inicial: no se puede borrar, solo archivar (active=false).' }) builtIn!: boolean;
  @ApiProperty({ type: PlanContentDto, nullable: true, description: 'null = usar las claves de traducción del frontend (PricingPlans.<id>.*).' })
  content!: PlanContentDto | null;
}

export function toPlanDto(plan: Plan): PlanDto {
  return {
    id: plan.id,
    priceCHF: plan.priceCHF,
    yearlyPriceCHF: plan.mode === 'monthly' ? plan.yearlyPriceCHF : null,
    maxActiveListings: plan.maxActiveListings,
    videosPerListing: plan.videosPerListing,
    mode: plan.mode,
    durationDays: plan.durationDays,
    featured: plan.featured,
    active: plan.active,
    featureKeys: plan.featureKeys,
    sortOrder: plan.sortOrder,
    builtIn: plan.builtIn,
    content: (plan.content as PlanContentDto | null) ?? null,
  };
}

export class UpdatePlanDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100_000) priceCHF?: number;
  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Solo planes mensuales; null quita la opción anual.' })
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  yearlyPriceCHF?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10_000) maxActiveListings?: number;
  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Vídeos por anuncio. `null` = el máximo general (3); `0` = sin vídeos. Bajarlo no borra los que ya hay.' }) @IsOptional() @IsInt() @Min(0) @Max(MAX_VIDEOS_PER_LISTING) videosPerListing?: number | null;
  @ApiPropertyOptional({ enum: PlanMode }) @IsOptional() @IsIn(Object.values(PlanMode)) mode?: PlanMode;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(3650)
  durationDays?: number | null;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() featured?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;

  @ApiPropertyOptional({ enum: FEATURE_KEYS, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(FEATURE_KEYS.length)
  @IsIn(FEATURE_KEYS, { each: true })
  featureKeys?: string[];
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;

  @ApiPropertyOptional({ type: PlanContentDto, nullable: true, description: 'null vuelve a las claves de traducción (solo planes builtIn).' })
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @ValidateNested()
  @Type(() => PlanContentDto)
  content?: PlanContentDto | null;
}

export class CreatePlanDto {
  @ApiProperty({ example: 'premium-plus', description: 'Identificador (slug), inmutable: a-z, 0-9 y guiones; 3–31 caracteres.' })
  @IsString()
  @Matches(/^[a-z][a-z0-9-]{2,30}$/, { message: 'id debe ser un slug: minúsculas, números y guiones (3–31 caracteres).' })
  id!: string;

  @ApiProperty() @IsInt() @Min(0) @Max(100_000) priceCHF!: number;
  @ApiPropertyOptional({ nullable: true, type: Number }) @IsOptional() @ValidateIf((_dto, value) => value !== null) @IsInt() @Min(0) @Max(1_000_000) yearlyPriceCHF?: number | null;
  @ApiProperty() @IsInt() @Min(1) @Max(10_000) maxActiveListings!: number;
  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Vídeos por anuncio. `null` = el máximo general (3); `0` = sin vídeos. Bajarlo no borra los que ya hay.' }) @IsOptional() @IsInt() @Min(0) @Max(MAX_VIDEOS_PER_LISTING) videosPerListing?: number | null;
  @ApiProperty({ enum: PlanMode }) @IsIn(Object.values(PlanMode)) mode!: PlanMode;

  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Obligatorio si mode=one_time (días de publicación).' })
  @ValidateIf((dto: CreatePlanDto) => dto.mode === PlanMode.one_time)
  @IsInt()
  @Min(1)
  @Max(3650)
  durationDays?: number | null;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() featured?: boolean;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional({ description: 'Por defecto, después del último.' }) @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;

  @ApiProperty({ type: PlanContentDto }) @IsDefined() @ValidateNested() @Type(() => PlanContentDto) content!: PlanContentDto;
}
