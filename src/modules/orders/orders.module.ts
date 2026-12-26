import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { AdminOrdersController, AdminPaymentsController, MyOrdersController, PaymentsController } from './orders.controller';
import { OrdersScheduler } from './orders.scheduler';
import { OrdersService } from './orders.service';
import { AdminServicesController, ServicesController } from './services.controller';
import { ServicesService } from './services.service';

/** Servicios de pago sueltos y sus pedidos. Contrato: docs/contrato-servicios-pagos.md. */
@Module({
  imports: [PaymentsModule],
  controllers: [ServicesController, AdminServicesController, MyOrdersController, AdminOrdersController, AdminPaymentsController, PaymentsController],
  providers: [ServicesService, OrdersService, OrdersScheduler],
})
export class OrdersModule {}
