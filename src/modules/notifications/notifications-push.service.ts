import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import webpush, { WebPushError } from 'web-push';
import { Locale, Role, type Notification } from '../../generated/prisma/client';
import type { EnvironmentVariables } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import { notificationText } from './notification-texts';
import type { PushSubscriptionDto } from './notifications.dto';

/** Lo que recibe el Service Worker del navegador (`public/nido-notifications-sw.js`). */
export interface PushPayload {
  title: string;
  body: string;
  /** Avisos con la misma etiqueta se sustituyen en lugar de acumularse. */
  tag: string;
  /** Ruta de la web a la que llevar al hacer clic. */
  url: string;
  notificationId: string;
}

const LOCALE_SEGMENT: Record<Locale, string> = { es: 'es', en: 'en', de_CH: 'de-CH', fr: 'fr' };
/** Si el navegador está apagado más tiempo, el aviso se descarta (seguirá en la bandeja). */
const PUSH_TTL_SECONDS = 24 * 60 * 60;

/**
 * Web Push (estándar W3C con claves VAPID): avisa aunque Nido no esté abierto en ninguna
 * pestaña, mientras el navegador esté en ejecución. Sin VAPID_* en el entorno queda desactivado
 * y el resto de canales funciona igual.
 */
@Injectable()
export class NotificationsPush {
  private readonly logger = new Logger(NotificationsPush.name);
  readonly publicKey: string | null;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly prisma: PrismaService,
  ) {
    const publicKey = config.get('VAPID_PUBLIC_KEY', { infer: true });
    const privateKey = config.get('VAPID_PRIVATE_KEY', { infer: true });
    const subject = config.get('VAPID_SUBJECT', { infer: true });
    if (publicKey && privateKey) {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      this.publicKey = publicKey;
    } else {
      this.publicKey = null;
    }
  }

  get enabled(): boolean {
    return this.publicKey !== null;
  }

  /** Guarda (o reasigna a esta cuenta) la suscripción del navegador. */
  async subscribe(userId: string, dto: PushSubscriptionDto, userAgent?: string): Promise<void> {
    const data = { userId, p256dh: dto.keys.p256dh, auth: dto.keys.auth, userAgent: userAgent?.slice(0, 300) ?? null };
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      create: { endpoint: dto.endpoint, ...data },
      update: data,
    });
  }

  async unsubscribe(userId: string, endpoint: string): Promise<void> {
    await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  }

  /**
   * Envía la notificación a todos los navegadores suscritos del usuario. Nunca lanza: el push es
   * un canal más y la notificación ya está guardada en la bandeja.
   */
  async send(notification: Notification, recipient: { language: Locale; role: Role }): Promise<void> {
    if (!this.enabled) return;
    const subscriptions = await this.prisma.pushSubscription.findMany({ where: { userId: notification.userId } });
    if (!subscriptions.length) return;

    const text = notificationText(recipient.language, notification.type, notification.params as { propertyTitle?: string } | null);
    const segment = LOCALE_SEGMENT[recipient.language] ?? 'es';
    const payload: PushPayload = {
      ...text,
      tag: `nido-${notification.userId}`,
      url: `/${segment}${recipient.role === Role.ADMIN ? (notification.type === 'property_reported' ? '/admin/denuncias' : '/admin/propiedades') : '/dashboard/notificaciones'}`,
      notificationId: notification.id,
    };
    const body = JSON.stringify(payload);

    await Promise.all(subscriptions.map(async (subscription) => {
      try {
        await webpush.sendNotification(
          { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
          body,
          { TTL: PUSH_TTL_SECONDS, urgency: 'high' },
        );
        await this.prisma.pushSubscription.update({ where: { id: subscription.id }, data: { lastUsedAt: new Date() } });
      } catch (error) {
        // 404/410: el navegador anuló la suscripción (permiso retirado, datos borrados…).
        if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410)) {
          await this.prisma.pushSubscription.deleteMany({ where: { id: subscription.id } });
          return;
        }
        this.logger.warn(`Push no entregado a ${new URL(subscription.endpoint).host}: ${String(error)}`);
      }
    }));
  }
}
