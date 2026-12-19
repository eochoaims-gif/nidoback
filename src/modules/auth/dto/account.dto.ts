import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class DeleteAccountDto {
  @ApiProperty({ description: 'Contraseña actual, para confirmar la eliminación.' })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password!: string;
}
