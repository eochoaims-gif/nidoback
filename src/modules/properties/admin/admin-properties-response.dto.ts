import { ApiProperty } from '@nestjs/swagger';
import { AdvertiserKind, Operation, PropertyStatus, PropertyType, Role, VerificationStatus } from '../../../generated/prisma/client';
import type { PropertyFieldChange } from '../domain/live-edit.policy';
import { PROPERTY_HISTORY_ACTIONS, type PropertyHistoryAction } from '../domain/property-history';
import { SENSITIVE_REASONS, type SensitiveReason } from '../domain/sensitive-changes';
import { OwnerPropertyDto } from '../property.dto';

export class MediaCountDto {
  @ApiProperty({ type: Number }) images!: number;
  @ApiProperty({ type: Number }) videos!: number;
  @ApiProperty({ type: Number }) documents!: number;
}

export class CompletionPercentageDto {
  @ApiProperty({ type: Number }) percentage!: number;
}

export class HistoryActorDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ enum: Role, enumName: 'Role' }) role!: Role;
}

export class BulkSkippedDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String, description: 'Código del error, p. ej. `invalid_status_transition`.' }) reason!: string;
}

export class AdminPropertyOwnerDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) email!: string;
  @ApiProperty({ enum: AdvertiserKind, enumName: 'AdvertiserKind', nullable: true }) kind!: AdvertiserKind | null;
  @ApiProperty({ type: String, description: '"" si no aplica.' }) companyName!: string;
  @ApiProperty({ enum: VerificationStatus, enumName: 'VerificationStatus', nullable: true }) verificationStatus!: VerificationStatus | null;
  @ApiProperty({ type: String, nullable: true }) planId!: string | null;
}

export class PendingCheckDto {
  @ApiProperty({ type: String, format: 'date-time' }) since!: string;
  @ApiProperty({ enum: SENSITIVE_REASONS, isArray: true }) reasons!: SensitiveReason[];
}

export class PreviousRejectionDto {
  @ApiProperty({ type: String, format: 'date-time' }) at!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Motivo que vio el anunciante.' }) reason!: string | null;
}

/** Fila del listado: sin descripción ni archivos completos. */
export class AdminPropertyListItemDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String }) slug!: string;
  @ApiProperty({ enum: PropertyStatus, enumName: 'PropertyStatus' }) status!: PropertyStatus;
  @ApiProperty({ enum: PropertyStatus, enumName: 'PropertyStatus', isArray: true }) availableTransitions!: PropertyStatus[];
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ enum: Operation, enumName: 'Operation' }) operation!: Operation;
  @ApiProperty({ enum: PropertyType, enumName: 'PropertyType', nullable: true }) propertyType!: PropertyType | null;
  @ApiProperty({ type: Number }) price!: number;
  @ApiProperty({ type: Number, nullable: true }) salePrice!: number | null;
  @ApiProperty({ type: Number, nullable: true }) rentPrice!: number | null;
  @ApiProperty({ type: String }) city!: string;
  @ApiProperty({ type: String }) neighborhood!: string;
  @ApiProperty({ type: String }) postalCode!: string;
  @ApiProperty({ type: Number, nullable: true }) area!: number | null;
  @ApiProperty({ type: Number, description: '0 si no aplica al tipo de inmueble.' }) bedrooms!: number;
  @ApiProperty({ type: Boolean }) featured!: boolean;
  @ApiProperty({ type: String, nullable: true }) badge!: string | null;
  @ApiProperty({ type: String, nullable: true }) thumbnailUrl!: string | null;
  @ApiProperty({ type: () => MediaCountDto }) mediaCount!: MediaCountDto;
  @ApiProperty({ type: () => CompletionPercentageDto }) completion!: CompletionPercentageDto;
  @ApiProperty({ type: String, nullable: true }) moderationNote!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) publishedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) expiresAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ type: () => PendingCheckDto, nullable: true, description: 'Cambios sensibles posteriores a la aprobación, sin comprobar. Solo en `published` y `paused`.' }) pendingCheck!: PendingCheckDto | null;
  @ApiProperty({ type: Boolean, description: 'Editado tras suspenderlo: no se puede reactivar, tiene que pasar por revisión.' }) editedSinceSuspension!: boolean;
  @ApiProperty({ type: () => PreviousRejectionDto, nullable: true, description: 'Solo en `in_review`: administración lo había rechazado en su último dictamen.' }) previousRejection!: PreviousRejectionDto | null;
  @ApiProperty({ type: () => AdminPropertyOwnerDto }) owner!: AdminPropertyOwnerDto;
}

export class AdminPropertyStatsDto {
  @ApiProperty({ type: Number }) total!: number;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } }) byStatus!: Record<PropertyStatus, number>;
  @ApiProperty({ type: Number, description: 'Anuncios con cambios sensibles por comprobar.' }) pendingCheck!: number;
}

export class PropertyHistoryItemDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ enum: PROPERTY_HISTORY_ACTIONS }) action!: PropertyHistoryAction;
  @ApiProperty({ enum: PropertyStatus, enumName: 'PropertyStatus', nullable: true }) fromStatus!: PropertyStatus | null;
  @ApiProperty({ enum: PropertyStatus, enumName: 'PropertyStatus' }) toStatus!: PropertyStatus;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: () => HistoryActorDto, nullable: true, description: 'null = sistema o cuenta eliminada.' }) actor!: HistoryActorDto | null;
  @ApiProperty({ type: String, nullable: true }) bulkId!: string | null;
  @ApiProperty({ type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, from: {}, to: {} }, required: ['field'] }, nullable: true, description: 'Solo en `edited`: campos cambiados por el anunciante en un anuncio publicado, pausado o suspendido (`media` = archivos).' }) changes!: PropertyFieldChange[] | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class BulkPreviewResultDto {
  @ApiProperty({ type: Number }) matched!: number;
  @ApiProperty({ type: Number, description: 'Cuántos admiten la acción ahora mismo.' }) eligible!: number;
  @ApiProperty({ type: String, format: 'date-time', description: 'Hora del servidor: enviarla como `asOf` al aplicar la acción.' }) asOf!: string;
}

export class BulkResultDto {
  @ApiProperty({ type: String }) bulkId!: string;
  @ApiProperty({ type: [String] }) succeeded!: string[];
  @ApiProperty({ type: () => [BulkSkippedDto] }) skipped!: BulkSkippedDto[];
}

export class AdminPropertyOwnerDetailDto extends AdminPropertyOwnerDto {
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
}

export class AdminPropertyDto extends OwnerPropertyDto {
  @ApiProperty({ type: () => PendingCheckDto, nullable: true, description: 'Cambios sensibles posteriores a la aprobación, sin comprobar. Solo en `published` y `paused`.' }) pendingCheck!: PendingCheckDto | null;
  @ApiProperty({ type: Boolean, description: 'Editado tras suspenderlo: no se puede reactivar, tiene que pasar por revisión.' }) editedSinceSuspension!: boolean;
  @ApiProperty({ type: () => PreviousRejectionDto, nullable: true, description: 'Solo en `in_review`: administración lo había rechazado en su último dictamen.' }) previousRejection!: PreviousRejectionDto | null;
  @ApiProperty({ type: () => AdminPropertyOwnerDetailDto }) owner!: AdminPropertyOwnerDetailDto;
}
