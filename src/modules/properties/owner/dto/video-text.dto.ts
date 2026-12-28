import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { TrimToNull } from '../../../../common/utils/transformers';

/** Texto opcional de un vídeo. Lo que no llega no cambia; `null` o vacío lo quita. */
export class VideoTextDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 80, description: 'Solo vídeos. `null` o vacío = sin título.' })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  title?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 300, description: 'Solo vídeos. `null` o vacío = sin descripción.' })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string | null;
}
