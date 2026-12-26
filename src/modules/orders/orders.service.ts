import {
  BadGatewayException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { reportError } from '../../common/monitoring/error-reporting';
import { rangeEnd, rangeStart } from '../../common/utils/date-range';
import type { EnvironmentVariables } from '../../config/env.validation';
import { type Order, OrderStatus, PaymentEventResult, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { type PaymentNotice, PaymentProvider } from '../payments/payment-provider';
import { type ApiLocale, toApiLocale } from '../users/user.mapper';
import { activateOrder } from './order-activation';
import { OrdersEmail } from './orders-email.service';
import {
  type AdminOrderDetailDto, type AdminOrderDto, type AdminOrdersQueryDto, type AdminPaymentEventDto, type CreateOrderDto, type IneligibleReason, type MyOrdersQueryDto,
  type MyServicesDto, type OrderCountsDto, type OrderDto, type PaymentEventsQueryDto, type ServiceEligibilityDto, toAdminOrderDetailDto, toAdminOrderDto, toAdminPaymentEventDto, toOrderDto,
} from './orders.dto';
import { type BuyerProfile, ineligibleReason, type TargetProperty } from './service-eligibility';
import { requiresProperty, type SellableService, type ServiceContentDto, type ServiceDto, toServiceDto } from './services.dto';
import { ServicesService } from './services.service';

const MINUTE_MS = 60_000;
/** Tiempo para pagar un pedido. */
export const CHECKOUT_TTL_MS = 60 * MINUTE_MS;
/** Con menos tiempo que esto no se reutiliza un pedido pendiente: podría caducar mientras paga. */
const REUSE_MARGIN_MS = 10 * MINUTE_MS;
/** Un pedido sin página de pago más antiguo que esto se quedó a medias (la API se reinició). */
const CHECKOUT_CREATION_MS = MINUTE_MS;

const buyerSelect = { select: { id: true, name: true, email: true } } as const;
const profileSelect = { kind: true, verificationStatus: true, planId: true, plan: { select: { active: true } } } as const;
const targetSelect = { id: true, title: true, status: true, expiresAt: true, featured: true, featuredUntil: true } as const;

const REASON_MESSAGES: Record<IneligibleReason, string> = {
  verification_required: 'Su cuenta de anunciante debe estar verificada.',
  service_not_eligible: 'Este servicio no está disponible para su tipo de cuenta o su plan.',
  plan_required: 'Necesita un plan activo.',
  property_not_published: 'El anuncio debe estar publicado.',
  property_without_expiry: 'Este anuncio no caduca.',
  already_featured: 'El anuncio ya está destacado.',
};

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly services: ServicesService,
    private readonly payments: PaymentProvider,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly emails: OrdersEmail,
  ) {}

  // ───────── Catálogo ─────────

  async catalog(): Promise<{ checkoutEnabled: boolean; items: ServiceDto[] }> {
    return { checkoutEnabled: this.payments.enabled, items: (await this.services.findSellable()).map(toServiceDto) };
  }

  async catalogFor(userId: string, propertyIds: string[] = []): Promise<MyServicesDto> {
    const [services, profile, properties] = await Promise.all([
      this.services.findSellable(),
      this.profile(userId),
      propertyIds.length ? this.prisma.property.findMany({ where: { id: { in: propertyIds }, ownerId: userId }, select: targetSelect }) : [],
    ]);
    const now = new Date();
    const check = (service: SellableService, property: TargetProperty | null): ServiceEligibilityDto => {
      const reason = ineligibleReason(service, profile, property, now);
      return { eligible: reason === null, reason };
    };
    return {
      checkoutEnabled: this.payments.enabled,
      items: services.map((service) => ({ ...toServiceDto(service), ...check(service, null) })),
      properties: properties.map((property) => ({ id: property.id, services: services.map((service) => ({ id: service.id, ...check(service, property) })) })),
    };
  }

  // ───────── Anunciante ─────────

  async create(userId: string, dto: CreateOrderDto): Promise<OrderDto> {
    if (!this.payments.enabled) throw new ConflictException({ code: 'CHECKOUT_DISABLED', message: 'Los pagos aún no están disponibles.' });
    const service = await this.services.getSellable(dto.serviceId);
    if (requiresProperty(service.kind) && !dto.propertyId) {
      throw new UnprocessableEntityException({ code: 'PROPERTY_REQUIRED', message: 'Indique a qué anuncio se aplica.' });
    }
    if (!requiresProperty(service.kind) && dto.propertyId) {
      throw new UnprocessableEntityException({ code: 'PROPERTY_NOT_ALLOWED', message: 'Este servicio no se aplica a un anuncio.' });
    }
    const property = dto.propertyId ? await this.ownProperty(userId, dto.propertyId) : null;
    const reason = ineligibleReason(service, await this.profile(userId), property, new Date());
    if (reason) {
      const body = { code: reason, message: REASON_MESSAGES[reason] };
      throw reason === 'verification_required' ? new ForbiddenException(body) : new UnprocessableEntityException(body);
    }
    if (dto.expectedPriceCHF !== service.priceCHF) {
      throw new ConflictException({ code: 'PRICE_CHANGED', message: 'El precio ha cambiado.', priceCHF: service.priceCHF });
    }

    const { order, reused } = await this.open(userId, service, property);
    return toOrderDto(reused ? order : await this.startCheckout(order, dto.locale ?? (await this.accountLocale(userId))));
  }

  async list(userId: string, query: MyOrdersQueryDto): Promise<Paginated<OrderDto>> {
    const where: Prisma.OrderWhereInput = {
      userId,
      ...(query.status?.length ? { status: { in: query.status } } : {}),
      ...(query.propertyId ? { propertyId: query.propertyId } : {}),
    };
    const [orders, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({ where, orderBy: { number: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.order.count({ where }),
    ]);
    return paginate(orders.map((order) => toOrderDto(order)), total, query.page, query.pageSize);
  }

  /** Un pedido ajeno responde 404 (evita IDOR). */
  async findOne(userId: string, id: string): Promise<OrderDto> {
    const order = await this.prisma.order.findFirst({ where: { id, userId } });
    if (!order) throw notFound();
    return toOrderDto(order);
  }

  async cancel(userId: string, id: string): Promise<OrderDto> {
    await this.findOne(userId, id);
    if (!(await this.close(id, OrderStatus.cancelled))) {
      throw new ConflictException({ code: 'ORDER_NOT_PENDING', message: 'El pedido ya no está pendiente.' });
    }
    return this.findOne(userId, id);
  }

  // ───────── Avisos del proveedor ─────────

  /**
   * Aplica un aviso ya verificado. Es idempotente: el aviso, el estado y el servicio se guardan en una sola transacción,
   * así que un fallo no deja nada a medias y el proveedor puede repetirlo.
   */
  async applyNotice(notice: PaymentNotice, now = new Date()): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Bloqueo: los avisos de un mismo pedido se procesan de uno en uno.
      await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${notice.orderId} FOR UPDATE`;
      const found = await tx.order.findUnique({ where: { id: notice.orderId } });
      const order = found?.provider === this.payments.id ? found : null;
      const result = order ? classify(order, notice) : PaymentEventResult.unmatched;
      const { count } = await tx.paymentEvent.createMany({
        data: [{
          provider: this.payments.id, eventId: notice.eventId, type: notice.type, result, amountRappen: notice.amountRappen, receivedAt: now,
          ...(order ? { orderId: order.id } : { reportedOrderId: notice.orderId.slice(0, 100) }),
        }],
        skipDuplicates: true,
      });
      if (!count) {
        await tx.paymentEvent.update({
          where: { provider_eventId: { provider: this.payments.id, eventId: notice.eventId } }, data: { repeats: { increment: 1 } },
        });
        return;
      }
      if (!order) {
        this.logger.warn(`Aviso de pago "${notice.type}" sin pedido.`);
      } else if (result === PaymentEventResult.mismatch) {
        this.logger.error(`Pedido ${order.number}: el importe cobrado no coincide.`);
        await tx.order.update({ where: { id: order.id }, data: { issue: 'amount_mismatch' } });
      } else if (result === PaymentEventResult.applied) {
        await tx.order.update({ where: { id: order.id }, data: await this.nextState(tx, order, notice, now) });
        if (notice.type === 'paid' || notice.type === 'refunded') await this.emails.enqueue(tx, order, `order_${notice.type}`);
      }
    });
    this.emails.dispatch();
  }

  private async nextState(tx: Prisma.TransactionClient, order: Order, notice: PaymentNotice, now: Date): Promise<Prisma.OrderUpdateInput> {
    if (notice.type === 'refunded') return { status: OrderStatus.refunded, refundedAt: now, issue: null };
    if (notice.type !== 'paid') return { status: notice.type, openKey: null };
    return { status: OrderStatus.paid, paidAt: now, openKey: null, ...(await activateOrder(tx, order, now)) };
  }

  /** Todos los avisos auténticos, también los que no cambiaron nada. Los de firma incorrecta no se guardan. */
  async paymentEvents(query: PaymentEventsQueryDto): Promise<Paginated<AdminPaymentEventDto>> {
    const where: Prisma.PaymentEventWhereInput = {
      ...(query.type?.length ? { type: { in: query.type } } : {}),
      ...(query.result?.length ? { result: { in: query.result } } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
      AND: [...(query.from ? [{ receivedAt: { gte: rangeStart(query.from) } }] : []), ...(query.to ? [{ receivedAt: rangeEnd(query.to) }] : [])],
    };
    const [events, total] = await this.prisma.$transaction([
      this.prisma.paymentEvent.findMany({
        where,
        include: { order: { select: { id: true, number: true, providerReference: true } } },
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.paymentEvent.count({ where }),
    ]);
    return paginate(events.map(toAdminPaymentEventDto), total, query.page, query.pageSize);
  }

  // ───────── Administración ─────────

  async adminList(query: AdminOrdersQueryDto): Promise<Paginated<AdminOrderDto>> {
    const text = query.q ? { contains: query.q, mode: 'insensitive' as const } : null;
    const number = /^\d{1,9}$/.test(query.q ?? '') ? Number(query.q) : null;
    const where: Prisma.OrderWhereInput = {
      ...(query.status?.length ? { status: { in: query.status } } : {}),
      ...(query.kind?.length ? { kind: { in: query.kind } } : {}),
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
      ...(query.buyerId ? { userId: query.buyerId } : {}),
      ...(query.propertyId ? { propertyId: query.propertyId } : {}),
      ...(query.needsAttention === undefined ? {} : { issue: query.needsAttention ? { not: null } : null }),
      AND: [
        ...(query.from ? [{ createdAt: { gte: rangeStart(query.from) } }] : []),
        ...(query.to ? [{ createdAt: rangeEnd(query.to) }] : []),
        ...(text ? [{ OR: [{ propertyTitle: text }, { user: { name: text } }, { user: { email: text } }, ...(number === null ? [] : [{ number }])] }] : []),
      ],
    };
    const orderBy = query.sortBy === 'paidAt' ? { paidAt: { sort: query.sortOrder, nulls: 'last' as const } } : { [query.sortBy]: query.sortOrder };
    const [orders, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where, include: { user: buyerSelect }, orderBy: [orderBy, { number: query.sortOrder }], skip: (query.page - 1) * query.pageSize, take: query.pageSize,
      }),
      this.prisma.order.count({ where }),
    ]);
    return paginate(orders.map(toAdminOrderDto), total, query.page, query.pageSize);
  }

  async counts(): Promise<OrderCountsDto> {
    const [groups, needsAttention] = await Promise.all([
      this.prisma.order.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.order.count({ where: { issue: { not: null } } }),
    ]);
    const byStatus = Object.fromEntries(Object.values(OrderStatus).map((status) => [status, 0])) as Record<OrderStatus, number>;
    for (const { status, _count } of groups) byStatus[status] = _count._all;
    return { byStatus, needsAttention };
  }

  async adminFindOne(id: string): Promise<AdminOrderDetailDto> {
    const order = await this.prisma.order.findUnique({ where: { id }, include: { user: buyerSelect, events: { orderBy: { receivedAt: 'asc' } } } });
    if (!order) throw notFound();
    return toAdminOrderDetailDto(order);
  }

  /** Reintenta aplicar un pedido cobrado. Si sigue sin poder, queda con el motivo actual en `issue`. */
  async retryActivation(id: string): Promise<AdminOrderDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${id} FOR UPDATE`;
      const order = await tx.order.findUnique({ where: { id } });
      if (!order) throw notFound();
      if (order.status !== OrderStatus.paid || order.effectEndsAt) {
        throw new ConflictException({ code: 'ORDER_NOT_ACTIVATABLE', message: 'Solo se puede aplicar un pedido cobrado que siga sin aplicarse.' });
      }
      await tx.order.update({ where: { id }, data: await activateOrder(tx, order, new Date()) });
    });
    return this.adminFindOne(id);
  }

  // ───────── Interno ─────────

  private profile(userId: string): Promise<BuyerProfile | null> {
    return this.prisma.advertiserProfile.findUnique({ where: { userId }, select: profileSelect });
  }

  private async ownProperty(userId: string, id: string) {
    const property = await this.prisma.property.findFirst({ where: { id, ownerId: userId }, select: targetSelect });
    if (!property) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
    return property;
  }

  /** Crea el pedido o devuelve el que ya está pendiente de pago (doble clic, volver atrás). */
  private async open(userId: string, service: SellableService, property: { id: string; title: string } | null): Promise<{ order: Order; reused: boolean }> {
    const openKey = `${userId}:${service.id}:${property?.id ?? ''}`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const now = Date.now();
      const current = await this.prisma.order.findUnique({ where: { openKey } });
      if (current) {
        const same = current.provider === this.payments.id && current.amountCHF === service.priceCHF && current.durationDays === service.durationDays;
        if (same && current.checkoutUrl && current.expiresAt.getTime() - now > REUSE_MARGIN_MS) return { order: current, reused: true };
        if (!current.checkoutUrl && now - current.createdAt.getTime() < CHECKOUT_CREATION_MS) break;
        await this.close(current.id, OrderStatus.cancelled);
      }
      try {
        const order = await this.prisma.order.create({
          data: {
            userId, serviceId: service.id, kind: service.kind, serviceContent: service.content as Prisma.InputJsonValue,
            amountCHF: service.priceCHF, durationDays: service.durationDays, propertyId: property?.id, propertyTitle: property?.title,
            openKey, provider: this.payments.id, expiresAt: new Date(now + CHECKOUT_TTL_MS),
          },
        });
        return { order, reused: false };
      } catch (error) {
        // Otra petición igual se adelantó: se mira su pedido.
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      }
    }
    throw new ConflictException({ code: 'ORDER_IN_PROGRESS', message: 'Ya se está preparando este pago. Inténtelo de nuevo en unos segundos.' });
  }

  /** Fuera de una transacción: la llamada al proveedor puede tardar. */
  private async startCheckout(order: Order, locale: ApiLocale): Promise<Order> {
    const content = order.serviceContent as unknown as ServiceContentDto;
    let checkout;
    try {
      checkout = await this.payments.createCheckout({
        orderId: order.id,
        orderNumber: order.number,
        amountCHF: order.amountCHF,
        description: (content[locale] ?? content.es).name,
        locale,
        returnUrl: this.buildReturnUrl(order.id, locale),
        expiresAt: order.expiresAt,
      });
    } catch (error) {
      await this.close(order.id, OrderStatus.failed);
      this.logger.error(`Pedido ${order.number}: el proveedor no creó el pago.`, error instanceof Error ? error.stack : String(error));
      reportError(error, { method: 'POST', path: '/me/orders' });
      throw new BadGatewayException({ code: 'PAYMENT_PROVIDER_ERROR', message: 'No se pudo iniciar el pago. Inténtelo de nuevo.' });
    }
    return this.prisma.order.update({ where: { id: order.id }, data: { providerReference: checkout.reference, checkoutUrl: checkout.url } });
  }

  /** Devuelve `false` si ya no estaba pendiente. */
  private async close(id: string, status: OrderStatus): Promise<boolean> {
    const { count } = await this.prisma.order.updateMany({ where: { id, status: OrderStatus.pending }, data: { status, openKey: null } });
    return count > 0;
  }

  private async accountLocale(userId: string): Promise<ApiLocale> {
    const { language } = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { language: true } });
    return toApiLocale(language);
  }

  /** Página a la que vuelve el usuario, haya pagado o no. */
  private buildReturnUrl(orderId: string, locale: ApiLocale): string {
    const url = new URL(this.config.get('PAYMENT_RETURN_URL', { infer: true }).replace('{locale}', encodeURIComponent(locale)));
    url.searchParams.set('order', orderId);
    return url.toString();
  }
}

const notFound = () => new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Pedido no encontrado.' });

/** Qué hacer con un aviso según el estado del pedido. */
function classify(order: Order, notice: PaymentNotice): PaymentEventResult {
  if (notice.type === 'refunded') return order.status === OrderStatus.paid ? PaymentEventResult.applied : PaymentEventResult.ignored;
  if (notice.type !== 'paid') return order.status === OrderStatus.pending ? PaymentEventResult.applied : PaymentEventResult.ignored;
  // Un cobro que llega tarde, con el pedido ya cancelado, también es dinero recibido: se aplica.
  if (order.status === OrderStatus.paid || order.status === OrderStatus.refunded) return PaymentEventResult.ignored;
  const matches = notice.currency.toUpperCase() === 'CHF' && notice.amountRappen === order.amountCHF * 100;
  return matches ? PaymentEventResult.applied : PaymentEventResult.mismatch;
}
