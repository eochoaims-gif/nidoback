import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { AdvertiserKind, DocumentKind, VerificationStatus } from '../../../generated/prisma/client';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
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
  @ApiProperty({ description: 'maxActiveListings del plan (0 sin plan).' }) limit!: number;
  @ApiProperty() used!: number;
  @ApiProperty() remaining!: number;
}

export class SelectPlanDto {
  @ApiProperty({ example: 'starter' })
  @IsString()
  @MaxLength(40)
  planId!: string;
}

export class AdminAdvertisersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'CSV de estados de verificación.', example: 'in_review' })
  @IsOptional()
  @CsvToArray()
  @IsArray()
  @IsIn(Object.values(VerificationStatus), { each: true })
  status?: VerificationStatus[];

  @ApiPropertyOptional({ description: 'Busca por nombre, correo, empresa o UID.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  q?: string;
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
