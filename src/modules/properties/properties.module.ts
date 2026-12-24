import { Module } from '@nestjs/common';
import { AdminPropertiesController } from './admin/admin-properties.controller';
import { AdminPropertiesService } from './admin/admin-properties.service';
import { AdvertiserEligibilityService } from './advertiser-eligibility.service';
import { CatalogController } from './catalog/catalog.controller';
import { CatalogService } from './catalog/catalog.service';
import { MyPropertiesController } from './owner/my-properties.controller';
import { MyPropertiesService } from './owner/my-properties.service';
import { PropertyExpirationScheduler } from './property-expiration.scheduler';
import { PropertyMapper } from './property.mapper';
import { VirtualToursService } from './tours/virtual-tours.service';

@Module({
  controllers: [CatalogController, MyPropertiesController, AdminPropertiesController],
  providers: [
    PropertyMapper,
    CatalogService,
    MyPropertiesService,
    AdminPropertiesService,
    AdvertiserEligibilityService,
    VirtualToursService,
    PropertyExpirationScheduler,
  ],
  exports: [PropertyMapper, AdminPropertiesService, AdvertiserEligibilityService],
})
export class PropertiesModule {}
