import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { RegisterIntent } from '../../../generated/prisma/client';
import { E164, NormalizePhone } from '../../../common/utils/phone';
import { Trim } from '../../../common/utils/transformers';
import { API_LOCALES, UserDto, type ApiLocale } from '../../users/user.mapper';

const lowerTrim = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));

export const REGISTER_PROFILES = ['particular', 'representante', 'inmobiliaria'] as const;
export type RegisterProfile = (typeof REGISTER_PROFILES)[number];

/** Mismo contrato que el asistente /register del frontend (RegisterValues). */
export class RegisterDto {
  @ApiProperty({ example: 'Maja Keller' })
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 'maja@example.com' })
  @lowerTrim()
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ enum: RegisterIntent })
  @IsIn(Object.values(RegisterIntent))
  intent!: RegisterIntent;

  @ApiPropertyOptional({ enum: REGISTER_PROFILES, description: 'Obligatorio si intent ≠ buscar.' })
  @ValidateIf((dto: RegisterDto) => dto.intent !== RegisterIntent.buscar)
  @IsIn(REGISTER_PROFILES)
  profile?: RegisterProfile;

  @ApiPropertyOptional({ example: 'Zürich' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  region?: string;

  @ApiPropertyOptional({ enum: API_LOCALES, default: 'es' })
  @IsOptional()
  @IsIn(API_LOCALES)
  language?: ApiLocale;

  @ApiPropertyOptional({ example: '+41 79 123 45 67', nullable: true, description: 'Opcional. Se guarda en E.164 (+41791234567); sin prefijo se asume Suiza.' })
  @NormalizePhone()
  @IsOptional()
  @IsString()
  @Matches(E164, { message: 'phone debe ser un teléfono internacional, p. ej. +41 79 123 45 67' })
  phone?: string | null;

  @ApiPropertyOptional({
    example: '2026-12-22',
    description: 'Versión (AAAA-MM-DD) de los términos que la persona aceptó. Se guarda con la hora del servidor. Opcional mientras haya clientes que no la envían.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'acceptedTermsVersion debe tener el formato AAAA-MM-DD' })
  acceptedTermsVersion?: string;
}

export class LoginDto {
  @ApiProperty()
  @lowerTrim()
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class AuthResponseDto {
  @ApiProperty() accessToken!: string;
  @ApiProperty({ example: 'Bearer' }) tokenType!: 'Bearer';
  @ApiProperty({ description: 'Segundos de validez del access token.' }) expiresIn!: number;
  @ApiProperty({ type: UserDto }) user!: UserDto;
}

/** Solicitud de enlace de recuperación. La respuesta es la misma exista o no la cuenta. */
export class ForgotPasswordDto {
  @ApiProperty({ example: 'maja@example.com' })
  @lowerTrim()
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

/** Restablecimiento con el token del enlace (fragmento `#token=` de la URL del correo). */
export class ResetPasswordDto {
  @ApiProperty({ description: 'Token del enlace (base64url, 43 caracteres).', example: 'q3Zb1V4mX0f9cN2kLr8T5wYh7JdEo6uPa1sGiQ_tB-M' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'token no válido' })
  token!: string;

  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;
}
