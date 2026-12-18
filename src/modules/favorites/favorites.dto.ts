import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';

export class SyncFavoritesDto {
  @ApiProperty({ type: [String], description: 'Ids o slugs guardados en el navegador (nido:favorites:v1).' })
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  propertyIds!: string[];
}
