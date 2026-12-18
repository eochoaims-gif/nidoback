import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { PropertiesModule } from '../properties/properties.module';
import { AdminAdvertisersController, AdvertiserController } from './advertisers.controller';
import { AdvertisersService } from './advertisers.service';

@Module({
  imports: [PlansModule, PropertiesModule],
  controllers: [AdvertiserController, AdminAdvertisersController],
  providers: [AdvertisersService],
})
export class AdvertisersModule {}
