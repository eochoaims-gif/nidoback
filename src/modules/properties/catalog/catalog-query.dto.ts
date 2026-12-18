import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { CsvToArray, QueryBoolean, Trim } from '../../../common/utils/transformers';
import {
  AMENITY_CODES, OPERATION_CODES, PROPERTY_SORT_CODES, PROPERTY_TYPE_CODES,
  type AmenityCode, type OperationCode, type PropertySortCode, type PropertyTypeCode,
} from '../contract-codes';

/**
 * Parámetros de GET /properties según el contrato del frontend
 * (`PublicPropertyQuery` en src/services/properties/contracts.ts).
 */
export class CatalogQueryDto extends PageQueryDto {
  /** El mapa y la comparación piden páginas grandes; el contrato admite hasta 100. */
  @ApiPropertyOptional({ default: 12, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  override pageSize = 12;

  @ApiPropertyOptional({ enum: OPERATION_CODES })
  @IsOptional()
  @IsIn(OPERATION_CODES)
  operation?: OperationCode;

  @ApiPropertyOptional({ description: 'Ciudad, barrio o código postal.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  city?: string;

  @ApiPropertyOptional({ description: 'Polígono dibujado: "lat,lng;lat,lng;…" (mínimo 3 puntos).' })
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  area?: string;

  @ApiPropertyOptional({ description: 'Vista del mapa: "south,west,north,east".' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bbox?: string;

  @ApiPropertyOptional({ description: 'CSV de tipos.', example: 'house,loft' })
  @IsOptional()
  @CsvToArray()
  @IsArray()
  @IsIn(PROPERTY_TYPE_CODES, { each: true })
  type?: PropertyTypeCode[];

  @ApiPropertyOptional({ description: 'Precio mínimo CHF (requiere operation).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minPrice?: number;

  @ApiPropertyOptional({ description: 'Precio máximo CHF (requiere operation).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxPrice?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  minBedrooms?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  minBathrooms?: number;

  @ApiPropertyOptional({ description: 'CSV de comodidades; todas deben cumplirse.', example: 'garden,pool' })
  @IsOptional()
  @CsvToArray()
  @IsArray()
  @ArrayMaxSize(AMENITY_CODES.length)
  @IsIn(AMENITY_CODES, { each: true })
  amenities?: AmenityCode[];

  @ApiPropertyOptional({ description: '"true" para solo destacadas.' })
  @IsOptional()
  @QueryBoolean()
  @IsBoolean()
  featured?: boolean;

  @ApiPropertyOptional({ enum: PROPERTY_SORT_CODES, default: 'relevance' })
  @IsOptional()
  @IsIn(PROPERTY_SORT_CODES)
  sort: PropertySortCode = 'relevance';

  @ApiPropertyOptional({ description: 'CSV de ids o slugs (favoritos y comparación, máx. 100).' })
  @IsOptional()
  @CsvToArray()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  ids?: string[];
}
