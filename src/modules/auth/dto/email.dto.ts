import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** Avisos que se pueden desactivar. Los de seguridad y los de compras se envían siempre. */
export const EMAIL_CATEGORIES = ['properties', 'verification'] as const;
export type EmailCategory = (typeof EMAIL_CATEGORIES)[number];

export class VerifyEmailDto {
  @ApiProperty({ description: 'Token del enlace (JWT).' })
  @IsString()
  @MaxLength(2000)
  @Matches(/^[\w-]+\.[\w-]+\.[\w-]+$/, { message: 'token no válido' })
  token!: string;
}

export class UpdateEmailPreferencesDto implements Partial<Record<EmailCategory, boolean>> {
  @ApiPropertyOptional({ description: 'Anuncios: revisión, vencimiento, suspensión y denuncias.' }) @IsOptional() @IsBoolean() properties?: boolean;
  @ApiPropertyOptional({ description: 'Verificación de la cuenta de anunciante.' }) @IsOptional() @IsBoolean() verification?: boolean;
}

export interface EmailSettingsDto {
  address: string;
  verified: boolean;
  /** `false` = la API no envía correos: no ofrecer la verificación. */
  sendingEnabled: boolean;
  preferences: Record<EmailCategory, boolean>;
}
