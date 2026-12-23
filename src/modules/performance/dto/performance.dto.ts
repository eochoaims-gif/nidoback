import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { CsvToArray, Trim } from '../../../common/utils/transformers';
import { PropertyStatus } from '../../../generated/prisma/client';
import { PERFORMANCE_DAYS, type PerformanceDays } from '../performance-period';

export const PROPERTY_EVENT_TYPES = ['view', 'whatsapp', 'phone', 'email'] as const;
export type PropertyEventType = (typeof PROPERTY_EVENT_TYPES)[number];

export const PERFORMANCE_SORTS = ['views', 'contacts', 'contactRate', 'favorites', 'title'] as const;

export class PropertyEventDto {
  @ApiProperty({ enum: PROPERTY_EVENT_TYPES })
  @IsIn(PROPERTY_EVENT_TYPES)
  type!: PropertyEventType;
}

export class PerformanceQueryDto {
  @ApiPropertyOptional({ enum: PERFORMANCE_DAYS, default: 30, description: 'Días del periodo, hoy incluido.' })
  @IsOptional()
  @Type(() => Number)
  @IsIn(PERFORMANCE_DAYS)
  days: PerformanceDays = 30;
}

export class PropertiesPerformanceQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: PERFORMANCE_DAYS, default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsIn(PERFORMANCE_DAYS)
  days: PerformanceDays = 30;

  @ApiPropertyOptional({ enum: PERFORMANCE_SORTS, default: 'views' })
  @IsOptional()
  @IsIn(PERFORMANCE_SORTS)
  sort: (typeof PERFORMANCE_SORTS)[number] = 'views';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'desc';

  @ApiPropertyOptional({ description: 'CSV de estados.', example: 'published,paused' })
  @IsOptional()
  @CsvToArray()
  @IsArray()
  @IsIn(Object.values(PropertyStatus), { each: true })
  status?: PropertyStatus[];

  @ApiPropertyOptional({ description: 'Busca en título y ciudad.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  q?: string;
}
