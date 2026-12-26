import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation';
import { LogMailer } from './log-mailer';
import { MailQueue } from './mail-queue.service';
import { Mailer } from './mailer';

@Global()
@Module({
  providers: [
    MailQueue,
    {
      provide: Mailer,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>): Mailer => {
        const production = config.get('NODE_ENV', { infer: true }) === 'production';
        switch (config.get('MAIL_DRIVER', { infer: true })) {
          case 'log':
            return new LogMailer(production);
        }
      },
    },
  ],
  exports: [Mailer, MailQueue],
})
export class MailModule {}
