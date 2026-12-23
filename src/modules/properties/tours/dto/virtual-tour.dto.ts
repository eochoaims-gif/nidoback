import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsNumber, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';

const ID = /^[a-zA-Z0-9_-]{1,60}$/;
/** URL https (http solo en localhost) o ruta del propio sitio, p. ej. /virtual-tour/demo/sala.jpg. `//otro-sitio` no vale. */
export const PANORAMA_URL = /^(https:\/\/|http:\/\/localhost[:/]|\/(?![/\\]))[^\s<>"'\\]+$/;

export class TourConnectionDto {
  @ApiProperty() @IsString() @Matches(ID) targetSceneId!: string;
  @ApiProperty({ description: 'Radianes.' }) @IsNumber() @Min(-Math.PI * 2) @Max(Math.PI * 2) yaw!: number;
  @ApiProperty({ description: 'Radianes.' }) @IsNumber() @Min(-Math.PI) @Max(Math.PI) pitch!: number;
}

export class TourSceneDto {
  @ApiProperty() @IsString() @Matches(ID) id!: string;
  @ApiProperty() @IsString() @Matches(ID) floorId!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @ApiProperty() @IsString() @MaxLength(1000) @Matches(PANORAMA_URL) panoramaUrl!: string;

  @ApiProperty({ type: [TourConnectionDto] })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TourConnectionDto)
  connections!: TourConnectionDto[];
}

export class TourFloorDto {
  @ApiProperty() @IsString() @Matches(ID) id!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(60) name!: string;
  @ApiProperty() @IsInt() @Min(-5) @Max(100) level!: number;
}

/** Mismo contrato que `VirtualTour` (src/lib/virtual-tour/types.ts), sin `id`. */
export class UpsertVirtualTourDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) title!: string;
  @ApiProperty() @IsString() @Matches(ID) startSceneId!: string;

  @ApiProperty({ type: [TourFloorDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => TourFloorDto)
  floors!: TourFloorDto[];

  @ApiProperty({ type: [TourSceneDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => TourSceneDto)
  scenes!: TourSceneDto[];
}
