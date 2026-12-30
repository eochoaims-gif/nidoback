import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { E164, NormalizePhone } from '../../../common/utils/phone';
import { Trim } from '../../../common/utils/transformers';
import { IsGoogleCredential } from '../../auth/dto/google-credential.decorator';
import { API_LOCALES, type ApiLocale } from '../user.mapper';

export class UpdateMeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  region?: string;

  @ApiPropertyOptional({ enum: API_LOCALES })
  @IsOptional()
  @IsIn(API_LOCALES)
  language?: ApiLocale;

  @ApiPropertyOptional({ example: '+41 79 123 45 67', nullable: true, description: 'E.164; null o "" lo elimina.' })
  @NormalizePhone()
  @IsOptional()
  @IsString()
  @Matches(E164, { message: 'phone debe ser un teléfono internacional, p. ej. +41 79 123 45 67' })
  phone?: string | null;
}

export class ChangePasswordDto {
  @ApiPropertyOptional({ description: 'Obligatoria si no se envía `googleCredential`.' })
  @ValidateIf((dto: ChangePasswordDto) => dto.googleCredential === undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword?: string;

  @ApiPropertyOptional({ description: 'Solo para la primera contraseña de una cuenta de Google: su ID token, emitido hace menos de 10 minutos.' })
  @ValidateIf((dto: ChangePasswordDto) => dto.googleCredential !== undefined)
  @IsGoogleCredential()
  googleCredential?: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;
}
