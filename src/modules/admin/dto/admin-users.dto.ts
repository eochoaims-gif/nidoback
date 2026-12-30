import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Role, VerificationStatus } from '../../../generated/prisma/client';
import { AdminPageQueryDto } from '../../../common/dto/pagination.dto';
import { CsvToArray, Trim } from '../../../common/utils/transformers';

export const USER_STATUSES = ['active', 'blocked'] as const;
export type UserStatusFilter = (typeof USER_STATUSES)[number];

export const ADMIN_USER_SORT_FIELDS = ['createdAt', 'name', 'email', 'propertiesCount', 'blockedAt'] as const;
export type AdminUserSortField = (typeof ADMIN_USER_SORT_FIELDS)[number];

export class AdminUsersQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ description: 'Busca en nombre y correo.' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({ type: String, description: 'CSV de roles.', example: 'USER,ADVERTISER' })
  @IsOptional()
  @CsvToArray()
  @IsArray()
  @IsIn(Object.values(Role), { each: true })
  role?: Role[];

  @ApiPropertyOptional({ type: String, description: 'CSV de estados de verificación (solo cuentas con perfil de anunciante).' })
  @IsOptional()
  @CsvToArray()
  @IsArray()
  @IsIn(Object.values(VerificationStatus), { each: true })
  verification?: VerificationStatus[];

  @ApiPropertyOptional({ enum: USER_STATUSES })
  @IsOptional()
  @IsIn(USER_STATUSES)
  status?: UserStatusFilter;

  @ApiPropertyOptional({ enum: ADMIN_USER_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(ADMIN_USER_SORT_FIELDS)
  sortBy: AdminUserSortField = 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}

export class AdminUsersByRoleDto implements Record<Role, number> {
  @ApiProperty() USER!: number;
  @ApiProperty() ADVERTISER!: number;
  @ApiProperty() ADMIN!: number;
}

export class AdminUserStatsDto {
  @ApiProperty() total!: number;
  @ApiProperty({ type: AdminUsersByRoleDto }) byRole!: AdminUsersByRoleDto;
  @ApiProperty() active!: number;
  @ApiProperty() blocked!: number;
  @ApiProperty({ description: 'Administradores invitados que aún no eligieron contraseña.' }) invitationPending!: number;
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
  @ApiProperty({ type: String, nullable: true, description: 'URL pública de la foto de perfil; null = sin foto.' }) avatarUrl!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Fecha del bloqueo; null = activa.' }) blockedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) blockedReason!: string | null;
  @ApiProperty({ description: 'Administrador invitado que aún no eligió contraseña.' }) invitationPending!: boolean;
  @ApiProperty({ type: AdminUserAdvertiserDto, nullable: true }) advertiser!: AdminUserAdvertiserDto | null;
  @ApiProperty({ description: 'Anuncios del usuario (todos los estados).' }) propertiesCount!: number;
  @ApiProperty({ description: 'Anuncios publicados.' }) activePropertiesCount!: number;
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
