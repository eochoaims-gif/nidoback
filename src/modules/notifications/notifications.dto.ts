import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { NotificationType } from '../../generated/prisma/client';
import { PageQueryDto } from '../../common/dto/pagination.dto';

export type NotificationCategory = 'properties' | 'verification' | 'contacts' | 'billing';

/** Igual que `NotificationCategory` del frontend (src/lib/notifications.ts). */
export const CATEGORY_TYPES: Record<NotificationCategory, NotificationType[]> = {
  properties: ['property_submitted', 'property_accepted', 'property_rejected', 'property_changes_requested', 'property_expiring'],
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
}
