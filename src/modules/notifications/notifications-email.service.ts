import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { webUrl } from '../../common/utils/web-url';
import type { EnvironmentVariables } from '../../config/env.validation';
import { EmailKind, type Notification, type Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { type MailContext, MailQueue } from '../mail/mail-queue.service';
import { noticeEmail } from '../mail/templates/account-emails';
import type { MailContent } from '../mail/templates/layout';
import { toApiLocale } from '../users/user.mapper';
import { hasNotificationText, notificationPath, notificationText } from './notification-texts';
import { categoryOf } from './notifications.dto';

/**
 * Canal de correo de las notificaciones. Solo a direcciones verificadas (una mal escrita puede ser de otra persona) y
 * según las preferencias de la cuenta, que se miran al encolar y otra vez al enviar.
 */
@Injectable()
export class NotificationsEmail implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: MailQueue,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  onModuleInit(): void {
    this.queue.register(EmailKind.notification, (context) => this.render(context));
  }

  async enqueue(tx: Prisma.TransactionClient, notifications: Notification[]): Promise<void> {
    if (!this.queue.enabled) return;
    const candidates = notifications.filter(({ type }) => hasNotificationText(type));
    if (!candidates.length) return;
    const recipients = await tx.user.findMany({
      where: { id: { in: candidates.map(({ userId }) => userId) }, emailVerifiedAt: { not: null } }, select: { id: true, emailOptOut: true },
    });
    const optOut = new Map(recipients.map((user) => [user.id, user.emailOptOut]));
    await this.queue.enqueue(tx, candidates
      .filter(({ userId, type }) => optOut.get(userId)?.includes(categoryOf(type)) === false)
      .map(({ id, userId }) => ({ userId, kind: EmailKind.notification, refId: id, dedupeKey: `notification:${id}` })));
  }

  dispatch(): void {
    this.queue.dispatch();
  }

  private async render({ user, refId }: MailContext): Promise<MailContent | null> {
    const notification = refId ? await this.prisma.notification.findUnique({ where: { id: refId } }) : null;
    if (!notification || notification.deletedAt || notification.resolvedAt) return null;
    if (user.blockedAt || !user.emailVerifiedAt || user.emailOptOut.includes(categoryOf(notification.type))) return null;
    const text = notificationText(user.language, notification.type, notification.params as { propertyTitle?: string } | null);
    const url = webUrl(this.config.get('PASSWORD_RESET_URL', { infer: true }), user.language, notificationPath(notification.type, user.role));
    return noticeEmail(toApiLocale(user.language), user.name, text, url);
  }
}
