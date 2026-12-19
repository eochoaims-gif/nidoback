import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Role, VerificationStatus } from '../../../generated/prisma/client';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { Trim } from '../../../common/utils/transformers';

export const USER_STATUSES = ['active', 'blocked'] as const;
export type UserStatusFilter = (typeof USER_STATUSES)[number];

export class AdminUsersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Busca en nombre y correo.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({ enum: Role })
  @IsOptional()
  @IsIn(Object.values(Role))
  role?: Role;

  @ApiPropertyOptional({ enum: USER_STATUSES })
  @IsOptional()
  @IsIn(USER_STATUSES)
  status?: UserStatusFilter;
}

export class AdminUserAdvertiserDto {
  @ApiProperty({ enum: VerificationStatus }) verificationStatus!: VerificationStatus;
  @ApiProperty({ type: String, nullable: true }) planId!: string | null;
}

export class AdminUserDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: Role }) role!: Role;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Fecha del bloqueo; null = activa.' }) blockedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) blockedReason!: string | null;
  @ApiProperty({ type: AdminUserAdvertiserDto, nullable: true }) advertiser!: AdminUserAdvertiserDto | null;
  @ApiProperty({ description: 'Anuncios del usuario (todos los estados).' }) propertiesCount!: number;
}

/** Motivo obligatorio de bloqueos y borrados (registro de seguridad; no se muestra al usuario). */
export class AdminUserActionDto {
  @ApiProperty({ maxLength: 500 })
  @Trim()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
