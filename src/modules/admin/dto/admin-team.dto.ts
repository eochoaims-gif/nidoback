import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Trim } from '../../../common/utils/transformers';
import { API_LOCALES, type ApiLocale } from '../../users/user.mapper';
import { AdminUserDto } from './admin-users.dto';

/** Toda acción sobre administradores pide la contraseña de quien la hace: una sesión robada no basta. */
export class ConfirmWithPasswordDto {
  @ApiProperty({ description: 'Contraseña del administrador que realiza la acción.' })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password!: string;
}

export class InviteAdminDto extends ConfirmWithPasswordDto {
  @ApiProperty({ example: 'ana@nido.ch' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'Ana Weber' })
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ enum: API_LOCALES, default: 'es' })
  @IsOptional()
  @IsIn(API_LOCALES)
  language?: ApiLocale;
}

export class RevokeAdminDto extends ConfirmWithPasswordDto {
  @ApiProperty({ maxLength: 500, description: 'Queda en el registro de seguridad.' })
  @Trim()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class AdminInvitationDto {
  @ApiProperty({ type: AdminUserDto }) user!: AdminUserDto;
  @ApiProperty({ description: 'Enlace de un solo uso para elegir la contraseña. Solo se devuelve ahora.' }) inviteUrl!: string;
  @ApiProperty() expiresAt!: string;
}
