import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsIn, IsISO8601, IsOptional, IsUUID } from 'class-validator';
import { AdminPageQueryDto } from '../../../common/dto/pagination.dto';
import { SECURITY_EVENTS, type SecurityEvent } from '../../../common/security/security-events.service';
import { CsvToArray } from '../../../common/utils/transformers';

export class AdminSecurityEventsQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ type: String, description: `CSV de: ${SECURITY_EVENTS.join(', ')}.` })
  @IsOptional()
  @CsvToArray()
  @IsArray()
  @IsIn(SECURITY_EVENTS, { each: true })
  event?: SecurityEvent[];

  @ApiPropertyOptional({ description: 'Cuenta afectada o administrador que actuó.' })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({ description: 'Desde (AAAA-MM-DD, hora suiza, o fecha con hora).' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ description: 'Hasta, incluido.' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class AdminSecurityEventDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: SECURITY_EVENTS }) event!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Cuenta afectada (puede ya no existir).' }) userId!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Administrador que actuó.' }) actorId!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Enmascarado.' }) email!: string | null;
  @ApiProperty({ type: String, nullable: true }) ip!: string | null;
  @ApiProperty({ type: String, nullable: true }) path!: string | null;
  @ApiProperty({ type: String, nullable: true }) detail!: string | null;
  @ApiProperty() createdAt!: string;
}
