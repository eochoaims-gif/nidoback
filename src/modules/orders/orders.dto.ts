import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from 'class-validator';
import { AdminPageQueryDto, PageQueryDto } from '../../common/dto/pagination.dto';
import { LEGACY_PROPERTY_ID } from '../../common/pipes/parse-property-id.pipe';
import { CsvToArray, StrictQueryBoolean, Trim } from '../../common/utils/transformers';
import { type Order, OrderStatus, type PaymentEvent, PaymentEventResult, ServiceKind } from '../../generated/prisma/client';
import type { PaymentEventType } from '../payments/payment-provider';
import { API_LOCALES, type ApiLocale } from '../users/user.mapper';
import type { AdminServiceDto, ServiceContentDto, ServiceDto } from './services.dto';

/** Por qué no se puede comprar un servicio. Mismo código que el error de `POST /me/orders`. */
export type IneligibleReason =
  | 'verification_required' | 'service_not_eligible' | 'plan_required'
  | 'property_not_published' | 'property_without_expiry' | 'already_featured';

/** Por qué un cobro necesita que lo revise administración. */
export type OrderIssue =
  | 'amount_mismatch' | 'buyer_deleted' | 'property_deleted'
  | 'property_not_published' | 'property_without_expiry' | 'already_featured';

export class CreateOrderDto {
  @ApiProperty({ example: 'featured' }) @IsString() @MaxLength(40) serviceId!: string;

  @ApiPropertyOptional({ description: 'Anuncio propio. Obligatorio si el servicio tiene `requiresProperty`.' })
  @IsOptional() @IsString() @Matches(LEGACY_PROPERTY_ID)
  propertyId?: string;

  @ApiProperty({ description: 'Precio que vio el usuario. Si ya no es ese: 409 price_changed.' }) @IsInt() @Min(1) expectedPriceCHF!: number;

  @ApiPropertyOptional({ enum: API_LOCALES, description: 'Idioma de la página de pago y de la vuelta. Por defecto, el de la cuenta.' })
  @IsOptional() @IsIn(API_LOCALES)
  locale?: ApiLocale;
}

export class MyServicesQueryDto {
  @ApiPropertyOptional({ type: String, description: 'CSV de anuncios propios (máximo 50): comprueba también si se puede aplicar a cada uno.' })
  @IsOptional() @CsvToArray() @IsArray() @ArrayMaxSize(50) @Matches(LEGACY_PROPERTY_ID, { each: true })
  propertyIds?: string[];
}

export class MyOrdersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ type: String, description: `CSV de: ${Object.values(OrderStatus).join(', ')}.` })
  @IsOptional() @CsvToArray() @IsArray() @IsIn(Object.values(OrderStatus), { each: true })
  status?: OrderStatus[];

  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(LEGACY_PROPERTY_ID) propertyId?: string;
}

export const ORDER_SORTS = ['createdAt', 'paidAt', 'amountCHF', 'number'] as const;

export class AdminOrdersQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ type: String, description: `CSV de: ${Object.values(OrderStatus).join(', ')}.` })
  @IsOptional() @CsvToArray() @IsArray() @IsIn(Object.values(OrderStatus), { each: true })
  status?: OrderStatus[];

  @ApiPropertyOptional({ type: String, description: `CSV de: ${Object.values(ServiceKind).join(', ')}.` })
  @IsOptional() @CsvToArray() @IsArray() @IsIn(Object.values(ServiceKind), { each: true })
  kind?: ServiceKind[];

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) serviceId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() buyerId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(LEGACY_PROPERTY_ID) propertyId?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Con `issue`: cobros que hay que revisar.' })
  @IsOptional() @StrictQueryBoolean() @IsBoolean()
  needsAttention?: boolean;

  @ApiPropertyOptional({ description: 'Número de pedido, nombre o correo del comprador, o título del anuncio.' })
  @IsOptional() @Trim() @IsString() @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({ description: 'Creado desde. Un día sin hora se interpreta en hora suiza.' }) @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @ApiPropertyOptional({ description: 'Creado hasta, inclusive.' }) @IsOptional() @IsISO8601({ strict: true }) to?: string;

  @ApiPropertyOptional({ enum: ORDER_SORTS, default: 'createdAt' }) @IsOptional() @IsIn(ORDER_SORTS) sortBy: (typeof ORDER_SORTS)[number] = 'createdAt';
  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' }) @IsOptional() @IsIn(['asc', 'desc']) sortOrder: 'asc' | 'desc' = 'desc';
}

const PAYMENT_EVENT_TYPES: PaymentEventType[] = ['paid', 'failed', 'cancelled', 'refunded'];

export class PaymentEventsQueryDto extends AdminPageQueryDto {
  @ApiPropertyOptional({ type: String, description: `CSV de: ${PAYMENT_EVENT_TYPES.join(', ')}.` })
  @IsOptional() @CsvToArray() @IsArray() @IsIn(PAYMENT_EVENT_TYPES, { each: true })
  type?: PaymentEventType[];

  @ApiPropertyOptional({ type: String, description: `CSV de: ${Object.values(PaymentEventResult).join(', ')}.` })
  @IsOptional() @CsvToArray() @IsArray() @IsIn(Object.values(PaymentEventResult), { each: true })
  result?: PaymentEventResult[];

  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() orderId?: string;
  @ApiPropertyOptional({ description: 'Recibido desde. Un día sin hora se interpreta en hora suiza.' }) @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @ApiPropertyOptional({ description: 'Recibido hasta, inclusive.' }) @IsOptional() @IsISO8601({ strict: true }) to?: string;
}

export interface ServiceEligibilityDto {
  eligible: boolean;
  reason: IneligibleReason | null;
}

/** `eligible` y `reason` se refieren a la cuenta; por anuncio, en `properties`. */
export interface MyServiceDto extends ServiceDto, ServiceEligibilityDto {}

export interface MyServicesDto {
  checkoutEnabled: boolean;
  items: MyServiceDto[];
  /** Solo los pedidos en `propertyIds` que existen y son suyos. */
  properties: { id: string; services: ({ id: string } & ServiceEligibilityDto)[] }[];
}

export interface AdminServicesDto {
  checkoutEnabled: boolean;
  provider: string;
  items: AdminServiceDto[];
}

export interface OrderCountsDto {
  byStatus: Record<OrderStatus, number>;
  needsAttention: number;
}

export interface OrderDto {
  id: string;
  number: number;
  status: OrderStatus;
  service: { id: string; kind: ServiceKind; content: ServiceContentDto };
  amountCHF: number;
  durationDays: number;
  property: { id: string | null; title: string } | null;
  checkoutUrl: string | null;
  expiresAt: string | null;
  effect: { startsAt: string; endsAt: string; active: boolean } | null;
  activationPending: boolean;
  createdAt: string;
  paidAt: string | null;
}

export interface AdminOrderDto extends OrderDto {
  buyer: { id: string; name: string; email: string } | null;
  provider: string;
  providerReference: string | null;
  issue: OrderIssue | null;
}

export interface AdminOrderDetailDto extends AdminOrderDto {
  events: PaymentEventDto[];
}

export interface PaymentEventDto {
  id: string;
  type: PaymentEventType;
  result: PaymentEventResult;
  amountCHF: number | null;
  /** Veces que el proveedor volvió a enviar este mismo aviso. */
  repeats: number;
  receivedAt: string;
}

export interface AdminPaymentEventDto extends PaymentEventDto {
  provider: string;
  providerReference: string | null;
  order: { id: string; number: number } | null;
  reportedOrderId: string | null;
}

export type OrderWithBuyer = Order & { user: { id: string; name: string; email: string } | null };

export function toOrderDto(order: Order, now = new Date()): OrderDto {
  const pending = order.status === OrderStatus.pending;
  const { effectStartsAt: startsAt, effectEndsAt: endsAt } = order;
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    service: { id: order.serviceId, kind: order.kind, content: order.serviceContent as unknown as ServiceContentDto },
    amountCHF: order.amountCHF,
    durationDays: order.durationDays,
    property: order.propertyTitle === null ? null : { id: order.propertyId, title: order.propertyTitle },
    checkoutUrl: pending && order.expiresAt > now ? order.checkoutUrl : null,
    expiresAt: pending ? order.expiresAt.toISOString() : null,
    effect: startsAt && endsAt
      ? { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), active: order.status === OrderStatus.paid && startsAt <= now && now < endsAt }
      : null,
    activationPending: order.status === OrderStatus.paid && !endsAt,
    createdAt: order.createdAt.toISOString(),
    paidAt: order.paidAt?.toISOString() ?? null,
  };
}

export function toAdminOrderDto(order: OrderWithBuyer): AdminOrderDto {
  return {
    ...toOrderDto(order),
    buyer: order.user,
    provider: order.provider,
    providerReference: order.providerReference,
    issue: order.issue as OrderIssue | null,
  };
}

export function toAdminOrderDetailDto(order: OrderWithBuyer & { events: PaymentEvent[] }): AdminOrderDetailDto {
  return {
    ...toAdminOrderDto(order),
    events: order.events.map(toPaymentEventDto),
  };
}

function toPaymentEventDto(event: PaymentEvent): PaymentEventDto {
  return {
    id: event.id,
    type: event.type as PaymentEventType,
    result: event.result,
    amountCHF: event.amountRappen === null ? null : event.amountRappen / 100,
    repeats: event.repeats,
    receivedAt: event.receivedAt.toISOString(),
  };
}

export function toAdminPaymentEventDto(
  event: PaymentEvent & { order: Pick<Order, 'id' | 'number' | 'providerReference'> | null },
): AdminPaymentEventDto {
  return {
    ...toPaymentEventDto(event),
    provider: event.provider,
    providerReference: event.order?.providerReference ?? null,
    order: event.order && { id: event.order.id, number: event.order.number },
    reportedOrderId: event.reportedOrderId,
  };
}
