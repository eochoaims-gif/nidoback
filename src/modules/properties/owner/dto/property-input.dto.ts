import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, Max, MaxLength, Min,
} from 'class-validator';
import { MediaKind, Operation, PropertyStatus, PropertyType } from '../../../../generated/prisma/client';
import { PageQueryDto } from '../../../../common/dto/pagination.dto';
import { CsvToArray, Trim } from '../../../../common/utils/transformers';

export class ChangeStatusDto {
  @ApiProperty({ enum: PropertyStatus })
  @IsIn(Object.values(PropertyStatus))
  status!: PropertyStatus;
}

export class MyPropertiesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'CSV de estados.', example: 'draft,published' })
  @IsOptional()
  @CsvToArray()
  @IsArray()
  @IsIn(Object.values(PropertyStatus), { each: true })
  status?: PropertyStatus[];

  @ApiPropertyOptional({ description: 'Busca en título, ciudad y dirección.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({ enum: ['updated', 'created', 'title', 'price'], default: 'updated' })
  @IsOptional()
  @IsIn(['updated', 'created', 'title', 'price'])
  sort: 'updated' | 'created' | 'title' | 'price' = 'updated';
}

export class RelatedLimitDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(12) limit = 3;
}
