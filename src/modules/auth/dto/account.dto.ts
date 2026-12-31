import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { IsGoogleCredential } from './google-credential.decorator';

/** Hace falta una de las dos: la contraseña o la confirmación con Google. */
export class DeleteAccountDto {
  @ApiPropertyOptional({ description: 'Contraseña actual. Obligatoria si no se envía `googleCredential`.' })
  @ValidateIf((dto: DeleteAccountDto) => dto.googleCredential === undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password?: string;

  @ApiPropertyOptional({ description: 'ID token de la cuenta de Google vinculada, emitido hace menos de 10 minutos.' })
  @ValidateIf((dto: DeleteAccountDto) => dto.googleCredential !== undefined)
  @IsGoogleCredential()
  googleCredential?: string;
}

export class DeletionTokenDto {
  @ApiProperty({ description: 'Token del enlace recibido por correo (fragmento `#token=…`).' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  token!: string;
}

export class DeletionTargetDto {
  @ApiProperty({ type: String, description: 'Correo de la cuenta que se eliminaría.' }) email!: string;
}
