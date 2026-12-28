import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { UploadPolicies } from '../../../storage/upload-policies';
import { VideoTextDto } from './video-text.dto';

const VIDEO_TYPES = Object.keys(UploadPolicies.propertyVideo.allowed);

/** Lo que el navegador declara del vídeo antes de subirlo (se comprueba otra vez con el archivo real). */
export class StartDirectUploadDto {
  @ApiProperty({ example: 'recorrido.mp4' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ enum: VIDEO_TYPES })
  @IsIn(VIDEO_TYPES)
  mimeType!: string;

  @ApiProperty({ description: 'Tamaño en bytes (máx. 100 MB).' })
  @IsInt()
  @Min(1)
  size!: number;
}

export class CompleteDirectUploadDto extends VideoTextDto {
  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  uploadToken!: string;
}
