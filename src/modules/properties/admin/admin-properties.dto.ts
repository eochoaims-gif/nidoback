import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import type { PropertyReviewDecision } from '../../../common/events/domain-events';
import { Trim } from '../../../common/utils/transformers';
import { MyPropertiesQueryDto } from '../owner/dto/property-input.dto';

export class AdminPropertiesQueryDto extends MyPropertiesQueryDto {}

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
