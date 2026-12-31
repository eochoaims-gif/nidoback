import { ApiProperty } from '@nestjs/swagger';
import { MediaKind, Operation, PropertyStatus } from '../../generated/prisma/client';
import {
  ALL_PROPERTY_TYPE_CODES, AMENITY_CODES, LISTING_OPERATION_CODES, OPERATION_CODES,
  type AmenityCode, type ListingOperationCode, type OperationCode, type PropertyTypeCode,
} from './contract-codes';
import type { PropertyEditing } from './domain/live-edit.policy';
import { SUBMISSION_ISSUES, type SubmissionIssue } from './domain/submission.policy';

export class GeoLocationDto {
  @ApiProperty({ type: Number }) latitude!: number;
  @ApiProperty({ type: Number }) longitude!: number;
}

export class PublicContactDto {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, description: 'Empresa del anunciante; "" si no tiene.' }) role!: string;
  @ApiProperty({ type: String }) email!: string;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Número internacional, listo para enlazar.' }) whatsapp!: string | null;
}

export class AdvertiserContactResponseDto {
  @ApiProperty({ type: Boolean }) useAccountContact!: boolean;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) email!: string;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ type: String, nullable: true }) whatsapp!: string | null;
}

export class AdvertiserAddressResponseDto {
  @ApiProperty({ type: String }) street!: string;
  @ApiProperty({ type: String }) postalCode!: string;
  @ApiProperty({ type: String }) city!: string;
  @ApiProperty({ type: String }) neighborhood!: string;
  @ApiProperty({ type: () => GeoLocationDto, nullable: true }) location!: GeoLocationDto | null;
}

export class CompletionDto {
  @ApiProperty({ type: Number }) percentage!: number;
  @ApiProperty({ enum: SUBMISSION_ISSUES, isArray: true, description: 'Lo que falta para enviar a revisión.' }) issues!: SubmissionIssue[];
}

export class MediaDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ enum: MediaKind, enumName: 'MediaKind' }) kind!: MediaKind;
  @ApiProperty({ type: Number }) position!: number;
  @ApiProperty({ type: String, nullable: true, description: 'null para documentos privados: se descargan con el endpoint autenticado.' }) url!: string | null;
  @ApiProperty({ type: String, nullable: true }) originalName!: string | null;
  @ApiProperty({ type: String, nullable: true }) mimeType!: string | null;
  @ApiProperty({ type: Number, nullable: true }) size!: number | null;
  @ApiProperty({ type: String, nullable: true, description: 'Solo vídeos.' }) title!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Solo vídeos.' }) description!: string | null;
}

export class PublicVideoDto {
  @ApiProperty({ type: String }) url!: string;
  @ApiProperty({ type: String, nullable: true }) title!: string | null;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
}

/**
 * Vista pública (catálogo y ficha): `PublicPropertyDto` del contrato del frontend
 * (src/services/properties/contracts.ts) más campos adicionales que la ficha aprovecha.
 */
export class PublicPropertyDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String }) slug!: string;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ enum: OPERATION_CODES }) operation!: OperationCode;
  @ApiProperty({ enum: ALL_PROPERTY_TYPE_CODES, nullable: true }) type!: PropertyTypeCode | null;
  @ApiProperty({ type: Number, description: 'CHF; mensual si `operation` es `rent`.' }) price!: number;
  @ApiProperty({ enum: ['CHF'] }) currency!: 'CHF';
  @ApiProperty({ type: Number, nullable: true, description: 'Gastos accesorios mensuales (Nebenkosten).' }) serviceCharges!: number | null;
  @ApiProperty({ type: String }) city!: string;
  @ApiProperty({ type: String }) neighborhood!: string;
  @ApiProperty({ type: () => GeoLocationDto, nullable: true, description: 'Ubicación aproximada (~100 m), nunca la dirección exacta.' }) location!: GeoLocationDto | null;
  @ApiProperty({ type: Number }) area!: number;
  @ApiProperty({ type: Number, nullable: true }) lotArea!: number | null;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) bedrooms!: number;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) bathrooms!: number;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) parking!: number;
  @ApiProperty({ type: Number, nullable: true }) yearBuilt!: number | null;
  @ApiProperty({ type: Number, nullable: true }) floor!: number | null;
  @ApiProperty({ type: [String] }) images!: string[];
  @ApiProperty({ type: String, nullable: true }) badge!: string | null;
  @ApiProperty({ type: Boolean }) featured!: boolean;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ type: [String] }) highlights!: string[];
  @ApiProperty({ enum: AMENITY_CODES, isArray: true }) amenities!: AmenityCode[];
  @ApiProperty({ type: String }) surroundings!: string;
  @ApiProperty({ type: () => PublicContactDto }) contact!: PublicContactDto;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) publishedAt!: string | null;
  @ApiProperty({ enum: LISTING_OPERATION_CODES, description: 'Operación real del anuncio (`both` = venta y alquiler).' }) listingOperation!: ListingOperationCode;
  @ApiProperty({ type: Number, nullable: true }) salePrice!: number | null;
  @ApiProperty({ type: Number, nullable: true }) rentPrice!: number | null;
  @ApiProperty({ type: Number }) halfBathrooms!: number;
  @ApiProperty({ type: String }) heating!: string;
  @ApiProperty({ type: String }) energyRating!: string;
  @ApiProperty({ type: [String] }) characteristics!: string[];
  @ApiProperty({ type: [String] }) videos!: string[];
  @ApiProperty({ type: () => [PublicVideoDto], description: 'Los mismos vídeos que `videos`, en el mismo orden, con su texto.' }) videoItems!: PublicVideoDto[];
  @ApiProperty({ type: Boolean }) hasVirtualTour!: boolean;
  @ApiProperty({ type: String, nullable: true }) advertiserKind!: string | null;
}

/** Archivo de un anuncio (`PropertyMediaDto` del contrato). */
export class PropertyMediaDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ enum: MediaKind, enumName: 'MediaKind' }) kind!: MediaKind;
  @ApiProperty({ type: String, description: 'Imágenes y videos: URL pública absoluta. Documentos: ruta autenticada relativa a la base de la API.' }) url!: string;
  @ApiProperty({ type: String }) fileName!: string;
  @ApiProperty({ type: String }) mimeType!: string;
  @ApiProperty({ type: Number }) size!: number;
  @ApiProperty({ type: Number }) position!: number;
  @ApiProperty({ type: String, nullable: true, description: 'Solo vídeos.' }) title!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Solo vídeos.' }) description!: string | null;
}

export class ListingLimitsDto {
  @ApiProperty({ type: Number, description: 'Máximo de vídeos de este anuncio según el plan actual. Puede ser menor que los que ya tiene.' }) videos!: number;
}

/** Vista del anunciante: `AdvertiserPropertyDto` del contrato más estado de flujo. */
export class AdvertiserPropertyDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ enum: PropertyStatus, enumName: 'PropertyStatus' }) status!: PropertyStatus;
  @ApiProperty({ type: String, nullable: true, description: 'Motivo de administración si el anuncio está rechazado, suspendido o en borrador con una observación vigente.' }) rejectionReason!: string | null;
  @ApiProperty({
    type: Boolean, nullable: true,
    description: '`false`: rechazado y sin cambios; enviarlo a revisión responde `409 unchanged_since_rejection`. `true`: ya cambió algo. `null`: no viene de un rechazo.',
  }) editedSinceRejection!: boolean | null;
  @ApiProperty({ type: String, nullable: true }) publicSlug!: string | null;
  @ApiProperty({ type: () => [PropertyMediaDto] }) media!: PropertyMediaDto[];
  @ApiProperty({ type: () => ListingLimitsDto }) limits!: ListingLimitsDto;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ enum: LISTING_OPERATION_CODES }) operation!: ListingOperationCode;
  @ApiProperty({ enum: ALL_PROPERTY_TYPE_CODES, nullable: true }) propertyType!: PropertyTypeCode | null;
  @ApiProperty({ type: Number, nullable: true }) salePrice!: number | null;
  @ApiProperty({ type: Number, nullable: true }) rentPrice!: number | null;
  @ApiProperty({ type: () => AdvertiserAddressResponseDto }) address!: AdvertiserAddressResponseDto;
  @ApiProperty({ type: Number }) area!: number;
  @ApiProperty({ type: Number, nullable: true }) lotArea!: number | null;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) bedrooms!: number;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) bathrooms!: number;
  @ApiProperty({ type: Number }) halfBathrooms!: number;
  @ApiProperty({ type: Number }) livingRooms!: number;
  @ApiProperty({ type: Number }) kitchens!: number;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) parking!: number;
  @ApiProperty({ type: Number, nullable: true }) floor!: number | null;
  @ApiProperty({ type: Number, nullable: true }) yearBuilt!: number | null;
  @ApiProperty({ type: String }) heating!: string;
  @ApiProperty({ type: String }) energyRating!: string;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ type: [String] }) characteristics!: string[];
  @ApiProperty({ enum: AMENITY_CODES, isArray: true }) amenities!: AmenityCode[];
  @ApiProperty({ type: [String] }) customAmenities!: string[];
  @ApiProperty({ type: () => AdvertiserContactResponseDto }) contact!: AdvertiserContactResponseDto;
  @ApiProperty({ type: String }) slug!: string;
  @ApiProperty({ enum: PropertyStatus, enumName: 'PropertyStatus', isArray: true }) availableTransitions!: PropertyStatus[];
  @ApiProperty({ type: Boolean }) editable!: boolean;
  @ApiProperty({ enum: ['full', 'partial', 'none'], description: '`full`: todo; `partial`: publicado o pausado, sin los campos que exigen revisión; `none`: nada.' }) editing!: PropertyEditing;
  @ApiProperty({ type: () => CompletionDto }) completion!: CompletionDto;
  @ApiProperty({ type: Boolean }) hasVirtualTour!: boolean;
  @ApiProperty({ type: Boolean }) featured!: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'Fin del destacado comprado; null si no caduca o no está destacado.', format: 'date-time' }) featuredUntil!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) publishedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) expiresAt!: string | null;
}

/** Vista del anunciante (dashboard y asistente). Compatible con `LocalProperty` del frontend. */
export class OwnerPropertyDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String }) slug!: string;
  @ApiProperty({ enum: PropertyStatus, enumName: 'PropertyStatus' }) status!: PropertyStatus;
  @ApiProperty({ enum: PropertyStatus, enumName: 'PropertyStatus', isArray: true }) availableTransitions!: PropertyStatus[];
  @ApiProperty({ type: Boolean }) editable!: boolean;
  @ApiProperty({ enum: ['full', 'partial', 'none'], description: '`full`: todo; `partial`: publicado o pausado, sin los campos que exigen revisión; `none`: nada.' }) editing!: PropertyEditing;
  @ApiProperty({ type: () => CompletionDto }) completion!: CompletionDto;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ enum: Operation, enumName: 'Operation' }) operation!: Operation;
  @ApiProperty({ type: String, nullable: true }) propertyType!: string | null;
  @ApiProperty({ type: Number }) price!: number;
  @ApiProperty({ type: Number, nullable: true }) salePrice!: number | null;
  @ApiProperty({ type: Number, nullable: true }) rentPrice!: number | null;
  @ApiProperty({ type: Number, nullable: true }) adminFee!: number | null;
  @ApiProperty({ type: String }) city!: string;
  @ApiProperty({ type: String }) neighborhood!: string;
  @ApiProperty({ type: String }) address!: string;
  @ApiProperty({ type: String }) postalCode!: string;
  @ApiProperty({ type: Number, nullable: true }) latitude!: number | null;
  @ApiProperty({ type: Number, nullable: true }) longitude!: number | null;
  @ApiProperty({ type: String }) contactName!: string;
  @ApiProperty({ type: String }) contactEmail!: string;
  @ApiProperty({ type: String }) contactPhone!: string;
  @ApiProperty({ type: String }) whatsappPhone!: string;
  @ApiProperty({ type: Boolean }) useRegistrationContact!: boolean;
  @ApiProperty({ type: Number, nullable: true }) area!: number | null;
  @ApiProperty({ type: Number, nullable: true }) lotArea!: number | null;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) bedrooms!: number;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) bathrooms!: number;
  @ApiProperty({ type: Number }) halfBathrooms!: number;
  @ApiProperty({ type: Number }) livingRooms!: number;
  @ApiProperty({ type: Number }) kitchens!: number;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) parking!: number;
  @ApiProperty({ type: Number, nullable: true }) floor!: number | null;
  @ApiProperty({ type: Number, nullable: true }) yearBuilt!: number | null;
  @ApiProperty({ type: String }) heating!: string;
  @ApiProperty({ type: String }) energyRating!: string;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ type: [String] }) characteristics!: string[];
  @ApiProperty({ type: [String] }) amenities!: string[];
  @ApiProperty({ type: () => [MediaDto] }) images!: MediaDto[];
  @ApiProperty({ type: () => [MediaDto] }) videos!: MediaDto[];
  @ApiProperty({ type: () => [MediaDto] }) documents!: MediaDto[];
  @ApiProperty({ type: Boolean }) hasVirtualTour!: boolean;
  @ApiProperty({ type: Boolean }) featured!: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'Fin del destacado comprado; null si no caduca o no está destacado.', format: 'date-time' }) featuredUntil!: string | null;
  @ApiProperty({ type: String, nullable: true }) badge!: string | null;
  @ApiProperty({ type: String, nullable: true }) moderationNote!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) publishedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) expiresAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt!: string;
}
