import {
  BadRequestException, Controller, Body, Get, HttpCode, HttpStatus, NotFoundException, Param, ParseEnumPipe, ParseUUIDPipe, Post, Query, type RawBodyRequest,
  Redirect, Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { Paginated } from '../../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { Role } from '../../generated/prisma/client';
import { FakePaymentProvider } from '../payments/fake-payment.provider';
import { InvalidPaymentSignatureError, type PaymentNotice, PaymentProvider } from '../payments/payment-provider';
import {
  type AdminOrderDetailDto, type AdminOrderDto, AdminOrdersQueryDto, type AdminPaymentEventDto, CreateOrderDto, MyOrdersQueryDto, type OrderCountsDto,
  type OrderDto, PaymentEventsQueryDto,
} from './orders.dto';
import { OrdersService } from './orders.service';

@ApiTags('orders')
@ApiBearerAuth()
@Roles(Role.ADVERTISER)
@Controller('me/orders')
export class MyOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Crea un pedido y devuelve `checkoutUrl`, la página donde se paga.',
    description: 'Repetirlo con uno pendiente devuelve el mismo. 409 checkout_disabled, price_changed, order_in_progress; 502 payment_provider_error.',
  })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOrderDto): Promise<OrderDto> {
    return this.orders.create(user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Mis compras, de la más reciente a la más antigua.' })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: MyOrdersQueryDto): Promise<Paginated<OrderDto>> {
    return this.orders.list(user.id, query);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string): Promise<OrderDto> {
    return this.orders.findOne(user.id, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancela un pedido sin pagar. 409 order_not_pending.' })
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string): Promise<OrderDto> {
    return this.orders.cancel(user.id, id);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @ApiOperation({ summary: 'Pedidos de todos los anunciantes.' })
  list(@Query() query: AdminOrdersQueryDto): Promise<Paginated<AdminOrderDto>> {
    return this.orders.adminList(query);
  }

  @Get('counts')
  @ApiOperation({ summary: 'Pedidos por estado y cobros por revisar (pestañas y contador del menú).' })
  counts(): Promise<OrderCountsDto> {
    return this.orders.counts();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Pedido con los avisos recibidos del proveedor.' })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<AdminOrderDetailDto> {
    return this.orders.adminFindOne(id);
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reintenta aplicar un pedido cobrado con `issue`. 409 order_not_activatable.' })
  activate(@Param('id', ParseUUIDPipe) id: string): Promise<AdminOrderDetailDto> {
    return this.orders.retryActivation(id);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/payments')
export class AdminPaymentsController {
  constructor(private readonly orders: OrdersService) {}

  @Get('events')
  @ApiOperation({ summary: 'Avisos auténticos del proveedor de pagos, los más recientes primero. Los de firma incorrecta no se guardan.' })
  events(@Query() query: PaymentEventsQueryDto): Promise<Paginated<AdminPaymentEventDto>> {
    return this.orders.paymentEvents(query);
  }
}

enum FakeResult {
  paid = 'paid',
  failed = 'failed',
  cancelled = 'cancelled',
}

/** Rutas a las que llama el proveedor, sin sesión: la autenticidad la da la firma. */
@ApiTags('payments')
@Public()
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly orders: OrdersService,
    private readonly payments: PaymentProvider,
  ) {}

  @Post('webhook')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiOperation({ summary: 'Avisos del proveedor de pagos, firmados. 400 invalid_signature. 404 sin proveedor configurado.' })
  async webhook(@Req() request: RawBodyRequest<Request>): Promise<void> {
    if (!this.payments.enabled) throw new NotFoundException({ code: 'PAYMENTS_DISABLED', message: 'No hay proveedor de pagos.' });
    let notice: PaymentNotice | null;
    try {
      notice = this.payments.parseNotice(request.rawBody ?? Buffer.alloc(0), request.headers);
    } catch (error) {
      if (!(error instanceof InvalidPaymentSignatureError)) throw error;
      throw new BadRequestException({ code: 'INVALID_SIGNATURE', message: 'Firma no válida.' });
    }
    if (notice) await this.orders.applyNotice(notice);
  }

  /** Página de pago simulada: solo existe con PAYMENT_DRIVER=fake, que producción rechaza al arrancar. */
  @Get('fake/checkout/:id')
  @Redirect()
  @ApiExcludeEndpoint()
  async fakeCheckout(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('result', new ParseEnumPipe(FakeResult, { optional: true })) result: FakeResult = FakeResult.paid,
  ): Promise<{ url: string }> {
    if (!(this.payments instanceof FakePaymentProvider)) throw new NotFoundException({ code: 'PAYMENTS_DISABLED', message: 'No disponible.' });
    const { amountCHF } = await this.orders.adminFindOne(id);
    await this.orders.applyNotice({ eventId: randomUUID(), type: result, orderId: id, amountRappen: amountCHF * 100, currency: 'CHF' });
    return { url: this.payments.returnUrl(id) };
  }
}
