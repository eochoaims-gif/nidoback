import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { AdminPageQueryDto } from '../../common/dto/pagination.dto';
import { Trim } from '../../common/utils/transformers';
import { type PropertyStatus, ReportCaseStatus, ReportReason } from '../../generated/prisma/client';

export const REPORT_DETAILS_MIN = 10;
export const REPORT_DETAILS_MAX = 1000;
export const REPORT_CASE_SORTS = ['lastReportAt', 'openedAt', 'reportCount'] as const;
export const REPORT_DECISIONS = ['dismiss', 'uphold', 'suspend'] as const;

export class CreatePropertyReportDto {
  @ApiProperty({ enum: ReportReason })
  @IsIn(Object.values(ReportReason))
  reason!: ReportReason;

  @ApiPropertyOptional({ minLength: REPORT_DETAILS_MIN, maxLength: REPORT_DETAILS_MAX, description: 'Obligatorio si `reason` es `other`.' })
  @ValidateIf((dto: CreatePropertyReportDto) => dto.reason === ReportReason.other || ![undefined, null, ''].includes(dto.details))
  @Trim()
  @IsString()
  @MinLength(REPORT_DETAILS_MIN)
  @MaxLength(REPORT_DETAILS_MAX)
  details?: string;
}

export class ReportCasesQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ enum: ['open', 'resolved', 'all'], default: 'open' })
  @IsOptional()
  @IsIn(['open', 'resolved', 'all'])
  status: 'open' | 'resolved' | 'all' = 'open';

  @ApiPropertyOptional({ enum: ReportReason, description: 'Casos con alguna denuncia por este motivo.' })
  @IsOptional()
  @IsIn(Object.values(ReportReason))
  reason?: ReportReason;

  @ApiPropertyOptional({ description: 'Busca en el título y la ciudad del anuncio y en el nombre y correo del anunciante.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({ enum: REPORT_CASE_SORTS, default: 'lastReportAt' })
  @IsOptional()
  @IsIn(REPORT_CASE_SORTS)
  sortBy: (typeof REPORT_CASE_SORTS)[number] = 'lastReportAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}

export class ResolveReportCaseDto {
  @ApiProperty({ enum: REPORT_DECISIONS, description: '`dismiss`: sin motivo. `uphold`: justificada, sin tocar el anuncio. `suspend`: justificada y suspende el anuncio.' })
  @IsIn(REPORT_DECISIONS)
  decision!: (typeof REPORT_DECISIONS)[number];

  @ApiPropertyOptional({ description: 'Solo con `suspend`, obligatorio: motivo que verá el anunciante. No debe identificar a quien denunció.' })
  @ValidateIf((dto: ResolveReportCaseDto) => dto.decision === 'suspend')
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(600)
  note?: string;

  @ApiPropertyOptional({ description: 'Nota interna de administración.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(600)
  internalNote?: string;

  @ApiPropertyOptional({ description: '`reportCount` que se está viendo. Si llegó otra denuncia: 409 stale_report_case.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedReportCount?: number;
}

export interface ReportCaseDto {
  id: string;
  status: ReportCaseStatus;
  /** Título cuando se abrió el caso. */
  propertyTitle: string;
  /** Datos actuales; `null` si el anunciante lo eliminó. */
  property: { id: string; slug: string; title: string; city: string; status: PropertyStatus } | null;
  owner: { id: string; name: string; email: string } | null;
  reportCount: number;
  /** Cuántas denuncias hay por cada motivo (solo motivos presentes). */
  reasons: Partial<Record<ReportReason, number>>;
  openedAt: string;
  lastReportAt: string;
  resolvedAt: string | null;
  resolvedBy: { id: string; name: string } | null;
  resolutionNote: string | null;
}

export interface ReportCaseDetailDto extends ReportCaseDto {
  /** Casos anteriores del mismo anunciante dados por justificados. */
  ownerUpheldCases: number;
  /** De la más reciente a la más antigua. `reporter` es `null` si no tenía sesión o eliminó su cuenta. */
  reports: { id: string; reason: ReportReason; details: string; createdAt: string; reporter: { id: string; name: string; email: string } | null }[];
}
