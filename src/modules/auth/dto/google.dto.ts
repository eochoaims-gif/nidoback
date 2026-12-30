import { ApiProperty, IntersectionType, PartialType, PickType } from '@nestjs/swagger';
import { IsIn, ValidateIf } from 'class-validator';
import { RegisterIntent } from '../../../generated/prisma/client';
import { IsGoogleCredential } from './google-credential.decorator';
import { REGISTER_PROFILES, RegisterDto, type RegisterProfile } from './auth.dto';

/** Mismas reglas que en `/auth/register`; solo se usan si hay que crear la cuenta. */
class GoogleSignupDto extends PartialType(PickType(RegisterDto, ['name', 'intent', 'region', 'language', 'phone', 'acceptedTermsVersion'] as const)) {}

class GoogleCredentialDto {
  @ApiProperty({ description: 'ID token que devuelve Google Identity Services.' })
  @IsGoogleCredential()
  credential!: string;

  @ApiProperty({ required: false, enum: REGISTER_PROFILES, description: 'Obligatorio si intent ≠ buscar.' })
  @ValidateIf((dto: GoogleAuthDto) => dto.profile !== undefined || (dto.intent !== undefined && dto.intent !== RegisterIntent.buscar))
  @IsIn(REGISTER_PROFILES)
  profile?: RegisterProfile;
}

export class GoogleAuthDto extends IntersectionType(GoogleCredentialDto, GoogleSignupDto) {}
