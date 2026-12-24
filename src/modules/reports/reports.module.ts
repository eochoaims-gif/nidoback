import { Module } from '@nestjs/common';
import { PropertiesModule } from '../properties/properties.module';
import { AdminReportsController, PropertyReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [PropertiesModule],
  controllers: [PropertyReportsController, AdminReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
