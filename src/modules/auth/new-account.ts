import { AdvertiserKind, RegisterIntent, Role, VerificationStatus, type Prisma } from '../../generated/prisma/client';
import { fromApiLocale } from '../users/user.mapper';
import type { RegisterDto, RegisterProfile } from './dto/auth.dto';

const PROFILE_TO_KIND: Record<RegisterProfile, AdvertiserKind> = {
  particular: AdvertiserKind.owner,
  representante: AdvertiserKind.representative,
  inmobiliaria: AdvertiserKind.agency,
};

/** Datos de una cuenta nueva, iguales con contraseña o con Google. */
export function newAccountData(dto: Omit<RegisterDto, 'password'>) {
  const publishes = dto.intent !== RegisterIntent.buscar;
  return {
    email: dto.email,
    name: dto.name,
    intent: dto.intent,
    role: publishes ? Role.ADVERTISER : Role.USER,
    region: dto.region ?? '',
    language: fromApiLocale(dto.language ?? 'es'),
    phone: dto.phone ?? null,
    termsAcceptances: dto.acceptedTermsVersion ? { create: { version: dto.acceptedTermsVersion } } : undefined,
    // Equivale a `seedAdvertiserDemo`: preselecciona el tipo sin verificar identidad.
    advertiser: publishes && dto.profile
      ? {
          create: {
            kind: PROFILE_TO_KIND[dto.profile],
            legalName: dto.name,
            representativeName: dto.name,
            contactEmail: dto.email,
            verificationStatus: VerificationStatus.draft,
          },
        }
      : undefined,
  } satisfies Omit<Prisma.UserCreateInput, 'passwordHash'>;
}
