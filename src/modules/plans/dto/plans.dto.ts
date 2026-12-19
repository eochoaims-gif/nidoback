import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, Max, Min, ValidateIf } from 'class-validator';
import { PlanMode, type Plan } from '../../../generated/prisma/client';

const FEATURE_KEYS = ['feature1', 'feature2', 'feature3', 'feature4', 'feature5'] as const;

/** Mismo contrato que `EditablePricingPlan` del frontend. */
export class PlanDto {
  @ApiProperty({ example: 'starter' }) id!: string;
  @ApiProperty() priceCHF!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Precio anual (solo mode=monthly). null = sin opción anual.' })
  yearlyPriceCHF!: number | null;
  @ApiProperty() maxActiveListings!: number;
  @ApiProperty({ enum: PlanMode }) mode!: PlanMode;
  @ApiProperty({ nullable: true, type: Number }) durationDays!: number | null;
  @ApiProperty() featured!: boolean;
  @ApiProperty() active!: boolean;
  @ApiProperty({ type: [String] }) featureKeys!: string[];
  @ApiProperty({ description: 'Orden de presentación (ascendente).' }) sortOrder!: number;
}

export function toPlanDto(plan: Plan): PlanDto {
  return {
    id: plan.id,
    priceCHF: plan.priceCHF,
    yearlyPriceCHF: plan.mode === 'monthly' ? plan.yearlyPriceCHF : null,
    maxActiveListings: plan.maxActiveListings,
    mode: plan.mode,
    durationDays: plan.durationDays,
    featured: plan.featured,
    active: plan.active,
    featureKeys: plan.featureKeys,
    sortOrder: plan.sortOrder,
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
}
