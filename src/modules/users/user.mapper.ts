import { ApiProperty } from '@nestjs/swagger';
import { Locale, Prisma, RegisterIntent, Role } from '../../generated/prisma/client';
import { PENDING_PASSWORD_HASH } from '../auth/password-hash.constants';

/** Idiomas de la cuenta, con los códigos del frontend (next-intl). Única lista: la usan DTOs, Swagger y correos. */
export const API_LOCALES = ['es', 'en', 'de-CH', 'fr', 'it'] as const;
export type ApiLocale = (typeof API_LOCALES)[number];

export function toApiLocale(locale: Locale): ApiLocale {
  return locale === Locale.de_CH ? 'de-CH' : locale;
}

export function fromApiLocale(locale: ApiLocale): Locale {
  return locale === 'de-CH' ? Locale.de_CH : locale;
}

/** Lo que hay que leer junto al usuario para devolver su `UserDto`. */
export const userInclude = { avatar: { select: { storageKey: true, visibility: true } } } satisfies Prisma.UserInclude;
export type UserWithAvatar = Prisma.UserGetPayload<{ include: typeof userInclude }>;

/** Una cuenta creada con Google no tiene contraseña; una invitación pendiente, tampoco. */
export function hasPassword(user: { passwordHash: string | null }): boolean {
  return user.passwordHash !== null && user.passwordHash !== PENDING_PASSWORD_HASH;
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
  @ApiProperty({ type: String, nullable: true, description: 'URL pública de la foto de perfil (WebP 512 × 512); null = sin foto.' }) avatarUrl!: string | null;
  @ApiProperty({ description: 'false = cuenta creada con Google que no ha elegido contraseña.' }) hasPassword!: boolean;
  @ApiProperty() createdAt!: string;
}

export function toUserDto(user: UserWithAvatar, avatarUrl: string | null): UserDto {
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
    avatarUrl,
    hasPassword: hasPassword(user),
    createdAt: user.createdAt.toISOString(),
  };
}
