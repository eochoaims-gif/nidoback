import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { Role } from '../../generated/prisma/client';
import { type AdminServicesDto, type MyServicesDto, MyServicesQueryDto } from './orders.dto';
import { PaymentProvider } from '../payments/payment-provider';
import { OrdersService } from './orders.service';
import { type AdminServiceDto, CreateServiceDto, type ServiceDto, UpdateServiceDto } from './services.dto';
import { ServicesService } from './services.service';

@ApiTags('services')
@Controller()
export class ServicesController {
  constructor(private readonly orders: OrdersService) {}

  @Public()
  @Get('services')
  @ApiOperation({ summary: 'Servicios activos y si se pueden comprar (`checkoutEnabled`).' })
  catalog(): Promise<{ checkoutEnabled: boolean; items: ServiceDto[] }> {
    return this.orders.catalog();
  }

  @ApiBearerAuth()
  @Roles(Role.ADVERTISER)
  @Get('me/services')
  @ApiOperation({ summary: 'Servicios activos, indicando cuáles puede comprar la cuenta y, con `propertyIds`, cada anuncio.' })
  mine(@CurrentUser() user: AuthenticatedUser, @Query() query: MyServicesQueryDto): Promise<MyServicesDto> {
    return this.orders.catalogFor(user.id, query.propertyIds);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/services')
export class AdminServicesController {
  constructor(
    private readonly services: ServicesService,
    private readonly payments: PaymentProvider,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Todos los servicios, también los inactivos.' })
  async findAll(): Promise<AdminServicesDto> {
    return { checkoutEnabled: this.payments.enabled, provider: this.payments.id, items: await this.services.findAll() };
  }

  @Post()
  @ApiOperation({ summary: 'Crea un servicio (inactivo por defecto). 409 service_id_taken; 422 service_incomplete, invalid_duration, unknown_plan.' })
  create(@Body() dto: CreateServiceDto): Promise<AdminServiceDto> {
    return this.services.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Cambia un servicio. No afecta a los pedidos ya hechos.' })
  update(@Param('id') id: string, @Body() dto: UpdateServiceDto): Promise<AdminServiceDto> {
    return this.services.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Borra un servicio sin pedidos. 409 service_in_use { orders }: archívelo con PATCH { active: false }.' })
  remove(@Param('id') id: string): Promise<void> {
    return this.services.remove(id);
  }
}
