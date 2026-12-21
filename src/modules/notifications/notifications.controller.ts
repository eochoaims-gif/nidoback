import { Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { Paginated } from '../../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import {
  NotificationsQueryDto, PushSubscriptionDto, RemovePushSubscriptionDto, UpdateNotificationDto, type NotificationDto,
  type NotificationsSummaryDto,
} from './notifications.dto';
import { NotificationsPush } from './notifications-push.service';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('me/notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly push: NotificationsPush,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: NotificationsQueryDto): Promise<Paginated<NotificationDto>> {
    return this.notifications.list(user.id, query);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() user: AuthenticatedUser): Promise<{ count: number }> {
    return this.notifications.unreadCount(user.id);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Cambios sin leer desde la última visita (al iniciar sesión)' })
  summary(@CurrentUser() user: AuthenticatedUser): Promise<NotificationsSummaryDto> {
    return this.notifications.summary(user.id);
  }

  @Post('seen')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Registra la última visita (tras mostrar el resumen o un aviso)' })
  markSeen(@CurrentUser() user: AuthenticatedUser): Promise<{ seenAt: string }> {
    return this.notifications.markSeen(user.id);
  }

  @Get('push/config')
  @ApiOperation({ summary: 'Clave pública VAPID para suscribir el navegador a Web Push' })
  pushConfig(): { enabled: boolean; publicKey: string | null } {
    return { enabled: this.push.enabled, publicKey: this.push.publicKey };
  }

  @Post('push/subscribe')
  @HttpCode(HttpStatus.NO_CONTENT)
  subscribePush(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PushSubscriptionDto,
    @Headers('user-agent') userAgent?: string,
  ): Promise<void> {
    return this.push.subscribe(user.id, dto, userAgent);
  }

  @Post('push/unsubscribe')
  @HttpCode(HttpStatus.NO_CONTENT)
  unsubscribePush(@CurrentUser() user: AuthenticatedUser, @Body() dto: RemovePushSubscriptionDto): Promise<void> {
    return this.push.unsubscribe(user.id, dto.endpoint);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  markAllRead(@CurrentUser() user: AuthenticatedUser): Promise<{ updated: number }> {
    return this.notifications.markAllRead(user.id);
  }

  @Post('clear-archived')
  @HttpCode(HttpStatus.OK)
  clearArchived(@CurrentUser() user: AuthenticatedUser): Promise<{ deleted: number }> {
    return this.notifications.clearArchived(user.id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateNotificationDto,
  ): Promise<NotificationDto> {
    return this.notifications.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.notifications.remove(user.id, id);
  }
}
