import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation';
import { FakePaymentProvider } from './fake-payment.provider';
import { DisabledPaymentProvider, PaymentProvider } from './payment-provider';

@Module({
  providers: [
    {
      provide: PaymentProvider,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>): PaymentProvider =>
        config.get('PAYMENT_DRIVER', { infer: true }) === 'fake'
          ? new FakePaymentProvider(`http://localhost:${config.get('PORT', { infer: true })}/api/v1`)
          : new DisabledPaymentProvider(),
    },
  ],
  exports: [PaymentProvider],
})
export class PaymentsModule {}
