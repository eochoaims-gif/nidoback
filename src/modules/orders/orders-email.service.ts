import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { webUrl } from '../../common/utils/web-url';
import type { EnvironmentVariables } from '../../config/env.validation';
import { EmailKind, type Order, OrderStatus, type Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { type MailContext, MailQueue } from '../mail/mail-queue.service';
import type { MailContent } from '../mail/templates/layout';
import { orderPaidEmail, orderRefundedEmail } from '../mail/templates/order-emails';
import { toApiLocale } from '../users/user.mapper';
import type { ServiceContentDto } from './services.dto';

/** Confirmación de pago y de devolución. Se envía siempre: no depende de las preferencias ni de la verificación. */
@Injectable()
export class OrdersEmail implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: MailQueue,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  onModuleInit(): void {
    this.queue.register(EmailKind.order_paid, (context) => this.render(context, OrderStatus.paid));
    this.queue.register(EmailKind.order_refunded, (context) => this.render(context, OrderStatus.refunded));
  }

  /** Dentro de la transacción que cambia el pedido. */
  async enqueue(tx: Prisma.TransactionClient, order: Pick<Order, 'id' | 'userId'>, kind: 'order_paid' | 'order_refunded'): Promise<void> {
    if (order.userId) await this.queue.enqueue(tx, [{ userId: order.userId, kind, refId: order.id, dedupeKey: `${kind}:${order.id}` }]);
  }

  dispatch(): void {
    this.queue.dispatch();
  }

  private async render({ user, refId }: MailContext, status: OrderStatus): Promise<MailContent | null> {
    const order = refId ? await this.prisma.order.findFirst({ where: { id: refId, userId: user.id, status } }) : null;
    if (!order) return null;
    const locale = toApiLocale(user.language);
    const content = order.serviceContent as unknown as ServiceContentDto;
    const url = webUrl(this.config.get('PASSWORD_RESET_URL', { infer: true }), user.language, '/dashboard/compras');
    const write = status === OrderStatus.paid ? orderPaidEmail : orderRefundedEmail;
    return write(locale, user.name, {
      number: order.number,
      service: (content[locale] ?? content.es).name,
      property: order.propertyTitle,
      amountCHF: order.amountCHF,
      effect: order.effectStartsAt && order.effectEndsAt ? { startsAt: order.effectStartsAt, endsAt: order.effectEndsAt } : null,
    }, url);
  }
}
