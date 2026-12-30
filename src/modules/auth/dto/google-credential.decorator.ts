import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength } from 'class-validator';

/** Forma de un ID token (JWT). Que sea válido lo comprueba `GoogleTokenVerifier`. */
export const IsGoogleCredential = () =>
  applyDecorators(IsString(), MaxLength(4096), Matches(/^[\w-]+\.[\w-]+\.[\w-]+$/, { message: '$property debe ser el ID token de Google' }));
