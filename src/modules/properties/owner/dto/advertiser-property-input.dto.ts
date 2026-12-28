import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, Max, MaxLength, Min,
  ValidateNested,
} from 'class-validator';
import { MediaKind } from '../../../../generated/prisma/client';
import { NormalizePhone } from '../../../../common/utils/phone';
import { Trim } from '../../../../common/utils/transformers';
import {
  AMENITY_CODES, joinAmenities, LISTING_OPERATION_CODES, PROPERTY_TYPE_CODES, toOperation, toPropertyType,
  type AmenityCode, type ListingOperationCode, type PropertyTypeCode,
} from '../../contract-codes';
import type { PropertyData } from '../../property-record';
import { VideoTextDto } from './video-text.dto';

const MAX_PRICE = 1_000_000_000;
const NOT_FOR_ALL_TYPES = 'Depende del tipo de inmueble: si no aplica, 422 field_not_applicable. `0`, `null` o vacío = sin dato.';

export class GeoPointDto {
  @ApiProperty() @IsLatitude() latitude!: number;
  @ApiProperty() @IsLongitude() longitude!: number;
}

export class AdvertiserAddressDto {
  @ApiPropertyOptional() @IsOptional() @Trim() @IsString() @MaxLength(160) street?: string;
  @ApiPropertyOptional() @IsOptional() @Trim() @IsString() @MaxLength(12) postalCode?: string;
  @ApiPropertyOptional() @IsOptional() @Trim() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsOptional() @Trim() @IsString() @MaxLength(80) neighborhood?: string;

  @ApiPropertyOptional({ type: GeoPointDto, nullable: true, description: 'Punto exacto elegido en el mapa.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => GeoPointDto)
  location?: GeoPointDto | null;
}

export class AdvertiserContactDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() useAccountContact?: boolean;
  @ApiPropertyOptional() @IsOptional() @Trim() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @Trim() @IsString() @MaxLength(254) email?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @NormalizePhone() @IsString() @MaxLength(40) phone?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @NormalizePhone() @IsString() @MaxLength(40) whatsapp?: string | null;
}

/**
 * Datos editables de un anuncio: `AdvertiserPropertyInputDto` del contrato del frontend.
 * Todos opcionales (POST, PUT y PATCH): el asistente guarda por pasos y la completitud
 * se valida al enviar a revisión (submission.policy.ts). `null` borra un valor opcional.
 */
export class AdvertiserPropertyInputDto {
  @ApiPropertyOptional() @IsOptional() @Trim() @IsString() @MaxLength(140) title?: string;
  @ApiPropertyOptional({ enum: LISTING_OPERATION_CODES }) @IsOptional() @IsIn(LISTING_OPERATION_CODES) operation?: ListingOperationCode;
  @ApiPropertyOptional({ enum: PROPERTY_TYPE_CODES, nullable: true }) @IsOptional() @IsIn(PROPERTY_TYPE_CODES) propertyType?: PropertyTypeCode | null;

  @ApiPropertyOptional({ nullable: true, description: 'CHF.' }) @IsOptional() @IsInt() @Min(0) @Max(MAX_PRICE) salePrice?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'CHF por mes.' }) @IsOptional() @IsInt() @Min(0) @Max(MAX_PRICE) rentPrice?: number | null;

  @ApiPropertyOptional({ type: AdvertiserAddressDto })
  @IsOptional() @ValidateNested() @Type(() => AdvertiserAddressDto)
  address?: AdvertiserAddressDto;

  @ApiPropertyOptional({ description: 'm².' }) @IsOptional() @IsInt() @Min(0) @Max(1_000_000) area?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'm².' }) @IsOptional() @IsInt() @Min(0) @Max(10_000_000) lotArea?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 100, description: NOT_FOR_ALL_TYPES }) @IsOptional() @IsInt() @Min(0) @Max(100) bedrooms?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 100, description: NOT_FOR_ALL_TYPES }) @IsOptional() @IsInt() @Min(0) @Max(100) bathrooms?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 100, description: NOT_FOR_ALL_TYPES }) @IsOptional() @IsInt() @Min(0) @Max(100) halfBathrooms?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 100, description: NOT_FOR_ALL_TYPES }) @IsOptional() @IsInt() @Min(0) @Max(100) livingRooms?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 100, description: NOT_FOR_ALL_TYPES }) @IsOptional() @IsInt() @Min(0) @Max(100) kitchens?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: 500, description: NOT_FOR_ALL_TYPES }) @IsOptional() @IsInt() @Min(0) @Max(500) parking?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, description: NOT_FOR_ALL_TYPES }) @IsOptional() @IsInt() @Min(-10) @Max(300) floor?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, description: NOT_FOR_ALL_TYPES }) @IsOptional() @IsInt() @Min(1500) @Max(2100) yearBuilt?: number | null;
  @ApiPropertyOptional({ description: NOT_FOR_ALL_TYPES }) @IsOptional() @Trim() @IsString() @MaxLength(60) heating?: string;
  @ApiPropertyOptional({ description: NOT_FOR_ALL_TYPES }) @IsOptional() @Trim() @IsString() @MaxLength(20) energyRating?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(8000) description?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) @MaxLength(80, { each: true })
  characteristics?: string[];

  @ApiPropertyOptional({ enum: AMENITY_CODES, isArray: true })
  @IsOptional() @IsArray() @ArrayMaxSize(AMENITY_CODES.length) @IsIn(AMENITY_CODES, { each: true })
  amenities?: AmenityCode[];

  @ApiPropertyOptional({ type: [String], description: 'Comodidades libres que no están en `amenities`.' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(80, { each: true })
  customAmenities?: string[];

  @ApiPropertyOptional({ type: AdvertiserContactDto })
  @IsOptional() @ValidateNested() @Type(() => AdvertiserContactDto)
  contact?: AdvertiserContactDto;
}

/** Contrato → datos del anuncio. Solo incluye lo que llega (actualización parcial). */
export function toPropertyData(dto: AdvertiserPropertyInputDto): PropertyData {
  const data: PropertyData = {};
  const set = <K extends keyof PropertyData>(key: K, value: PropertyData[K] | undefined) => {
    if (value !== undefined) data[key] = value;
  };
  set('title', dto.title);
  set('operation', dto.operation ? toOperation(dto.operation) : undefined);
  set('propertyType', dto.propertyType === undefined ? undefined : dto.propertyType ? toPropertyType(dto.propertyType) : null);
  set('salePrice', dto.salePrice);
  set('rentPrice', dto.rentPrice);
  if (dto.address) {
    set('address', dto.address.street);
    set('postalCode', dto.address.postalCode);
    set('city', dto.address.city);
    set('neighborhood', dto.address.neighborhood);
    if (dto.address.location !== undefined) {
      set('latitude', dto.address.location?.latitude ?? null);
      set('longitude', dto.address.location?.longitude ?? null);
    }
  }
  set('area', dto.area === 0 ? null : dto.area);
  set('lotArea', dto.lotArea);
  set('bedrooms', dto.bedrooms);
  set('bathrooms', dto.bathrooms);
  set('halfBathrooms', dto.halfBathrooms);
  set('livingRooms', dto.livingRooms);
  set('kitchens', dto.kitchens);
  set('parking', dto.parking);
  set('floor', dto.floor);
  set('yearBuilt', dto.yearBuilt);
  set('heating', dto.heating);
  set('energyRating', dto.energyRating);
  set('description', dto.description);
  set('characteristics', dto.characteristics);
  if (dto.amenities !== undefined || dto.customAmenities !== undefined) {
    set('amenities', joinAmenities(dto.amenities ?? [], dto.customAmenities ?? []));
  }
  if (dto.contact) {
    set('useRegistrationContact', dto.contact.useAccountContact);
    set('contactName', dto.contact.name);
    set('contactEmail', dto.contact.email);
    set('contactPhone', dto.contact.phone === undefined ? undefined : dto.contact.phone ?? '');
    set('whatsappPhone', dto.contact.whatsapp === undefined ? undefined : dto.contact.whatsapp ?? '');
  }
  return data;
}

export class UploadMediaBodyDto extends VideoTextDto {
  @ApiPropertyOptional({ enum: MediaKind, description: 'Tipo de archivo (también se admite `?kind=`).' })
  @IsOptional()
  @IsIn(Object.values(MediaKind))
  kind?: MediaKind;
}

export class UploadMediaQueryDto {
  @ApiPropertyOptional({ enum: MediaKind })
  @IsOptional()
  @IsIn(Object.values(MediaKind))
  kind?: MediaKind;
}

export class ReorderMediaContractDto {
  @ApiProperty({ enum: MediaKind })
  @IsIn(Object.values(MediaKind))
  kind!: MediaKind;

  @ApiProperty({ type: [String], description: 'Ids de medios en el nuevo orden.' })
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  mediaIds!: string[];
}
