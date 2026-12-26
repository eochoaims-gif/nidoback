import { ApiProperty } from '@nestjs/swagger';
import { Locale, RegisterIntent, Role, type User } from '../../generated/prisma/client';

/** Idiomas de la cuenta, con los códigos del frontend (next-intl). Única lista: la usan DTOs, Swagger y correos. */
export const API_LOCALES = ['es', 'en', 'de-CH', 'fr'] as const;
export type ApiLocale = (typeof API_LOCALES)[number];

export function toApiLocale(locale: Locale): ApiLocale {
  return locale === Locale.de_CH ? 'de-CH' : locale;
}

export function fromApiLocale(locale: ApiLocale): Locale {
  return locale === 'de-CH' ? Locale.de_CH : locale;
}

export class UserDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: Role }) role!: Role;
  @ApiProperty({ enum: RegisterIntent }) intent!: RegisterIntent;
  @ApiProperty() region!: string;
  @ApiProperty({ enum: API_LOCALES }) language!: ApiLocale;
  @ApiProperty({ type: String, nullable: true, example: '+41791234567' }) phone!: string | null;
  @ApiProperty({ description: 'Ha confirmado que la dirección es suya.' }) emailVerified!: boolean;
  @ApiProperty() createdAt!: string;
}

export function toUserDto(user: User): UserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    intent: user.intent,
    region: user.region,
    language: toApiLocale(user.language),
    phone: user.phone,
    emailVerified: user.emailVerifiedAt !== null,
    createdAt: user.createdAt.toISOString(),
  };
}
