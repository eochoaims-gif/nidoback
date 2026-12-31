import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';
import { NotificationType } from '../../generated/prisma/client';
import { PageQueryDto } from '../../common/dto/pagination.dto';

export type NotificationCategory = 'properties' | 'verification' | 'contacts' | 'billing';

/** Igual que `NotificationCategory` del frontend (src/lib/notifications.ts). */
export const CATEGORY_TYPES: Record<NotificationCategory, NotificationType[]> = {
  properties: ['property_submitted', 'property_accepted', 'property_rejected', 'property_changes_requested', 'property_expiring', 'property_paused', 'property_reactivated', 'property_reported', 'property_sensitive_edit', 'report_upheld', 'report_dismissed'],
  verification: ['verification_approved', 'verification_rejected', 'verification_changes_requested', 'verification_suspended'],
  contacts: ['inquiry_received'],
  billing: ['billing_payment_failed', 'billing_plan_expiring'],
};

export function categoryOf(type: NotificationType): NotificationCategory {
  return (Object.keys(CATEGORY_TYPES) as NotificationCategory[]).find((category) => CATEGORY_TYPES[category].includes(type))!;
}

export class NotificationsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['properties', 'verification', 'contacts', 'billing'] })
  @IsOptional()
  @IsIn(['properties', 'verification', 'contacts', 'billing'])
  category?: NotificationCategory;

  @ApiPropertyOptional({ enum: ['all', 'inbox', 'unread', 'archived'], default: 'inbox', description: '`all` = bandeja y archivadas.' })
  @IsOptional()
  @IsIn(['all', 'inbox', 'unread', 'archived'])
  view: 'all' | 'inbox' | 'unread' | 'archived' = 'inbox';
}

export class UpdateNotificationDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() read?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  category: NotificationCategory;
  /** Datos variables; el texto se traduce en la UI a partir de `type`. */
  params: { propertyTitle?: string; feedback?: string } | null;
  propertyId: string | null;
  createdAt: string;
  readAt: string | null;
  archivedAt: string | null;
  /** Ya no requiere acción (p. ej. otro administrador revisó el anuncio). */
  resolvedAt: string | null;
}

/** Resumen al iniciar sesión: cambios ocurridos desde la última vez que se le mostraron. */
export interface NotificationsSummaryDto {
  unreadCount: number;
  /** Última visita registrada; `null` si nunca se registró. */
  seenAt: string | null;
  /** Sin leer creadas después de `seenAt` (todas las sin leer si `seenAt` es `null`). */
  newSinceCount: number;
  /** La más reciente de esas, para mostrar su texto. */
  latest: NotificationDto | null;
}

/**
 * Servicios de push admitidos (Chrome/Edge/Opera, Firefox, Safari y Windows). La API envía
 * peticiones a `endpoint`: limitarlo evita que se use para llegar a otros hosts (SSRF).
 */
export const PUSH_ENDPOINT_PATTERN =
  /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)\/\S+$/i;

export class PushKeysDto {
  @ApiProperty() @IsString() @MaxLength(200) p256dh!: string;
  @ApiProperty() @IsString() @MaxLength(100) auth!: string;
}

/** `PushSubscription.toJSON()` del navegador (sin `expirationTime`). */
export class PushSubscriptionDto {
  @ApiProperty({ description: 'URL del servicio de push del navegador.' })
  @IsString()
  @MaxLength(1000)
  @Matches(PUSH_ENDPOINT_PATTERN, { message: 'endpoint no es un servicio de push admitido.' })
  endpoint!: string;

  @ApiProperty({ type: PushKeysDto })
  @ValidateNested()
  @Type(() => PushKeysDto)
  keys!: PushKeysDto;
}

export class RemovePushSubscriptionDto {
  @ApiProperty() @IsString() @MaxLength(1000) endpoint!: string;
}
