import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsDelivery } from './notifications-delivery.service';
import { NotificationsEmail } from './notifications-email.service';
import { NotificationsListener } from './notifications.listener';
import { NotificationsPush } from './notifications-push.service';
import { NotificationsRealtime } from './notifications-realtime.service';
import { NotificationsService } from './notifications.service';
import { NotificationsStreamController } from './notifications-stream.controller';

@Module({
  controllers: [NotificationsStreamController, NotificationsController],
  providers: [NotificationsService, NotificationsListener, NotificationsDelivery, NotificationsRealtime, NotificationsPush, NotificationsEmail],
  exports: [NotificationsService, NotificationsRealtime],
})
export class NotificationsModule {}
