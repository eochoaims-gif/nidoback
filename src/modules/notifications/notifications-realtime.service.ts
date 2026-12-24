import { Injectable } from '@nestjs/common';
import type { NotificationType } from '../../generated/prisma/client';
import type { NotificationDto } from './notifications.dto';

/** Mensajes que reciben los navegadores conectados al stream (`GET /me/notifications/stream`). */
export type RealtimeMessage =
  | { event: 'notification'; id: string; data: { notification: NotificationDto; unreadCount: number } }
  /** Avisos que ya no requieren acción (otro administrador revisó o el anunciante retiró el anuncio). */
  | { event: 'resolved'; data: { notificationType: NotificationType; propertyId: string; unreadCount: number } }
  | { event: 'sync'; data: { unreadCount: number } };

type Listener = (message: RealtimeMessage) => void;

/**
 * Bus en tiempo real dentro del proceso: reparte los mensajes a las conexiones abiertas de cada
 * usuario (un usuario puede tener varias pestañas o dispositivos).
 *
 * Con varias instancias de la API detrás de un balanceador, cada una solo conoce sus propias
 * conexiones: sustituir esta clase por una implementación con Redis pub/sub o Postgres
 * LISTEN/NOTIFY con la misma interfaz (`publish` / `subscribe`).
 */
@Injectable()
export class NotificationsRealtime {
  private readonly listeners = new Map<string, Set<Listener>>();

  subscribe(userId: string, listener: Listener): () => void {
    const set = this.listeners.get(userId) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(userId, set);
    return () => {
      set.delete(listener);
      if (!set.size) this.listeners.delete(userId);
    };
  }

  publish(userId: string, message: RealtimeMessage): void {
    this.listeners.get(userId)?.forEach((listener) => {
      try { listener(message); } catch { /* una conexión rota no afecta a las demás */ }
    });
  }

  /** Conexiones abiertas (para métricas y pruebas). */
  connections(userId?: string): number {
    if (userId) return this.listeners.get(userId)?.size ?? 0;
    let total = 0;
    this.listeners.forEach((set) => { total += set.size; });
    return total;
  }
}
