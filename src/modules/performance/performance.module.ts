import { Module } from '@nestjs/common';
import { PerformanceController, PropertyEventsController } from './performance.controller';
import { PerformanceRecorder } from './performance-recorder.service';
import { PerformanceService } from './performance.service';

@Module({
  controllers: [PropertyEventsController, PerformanceController],
  providers: [PerformanceRecorder, PerformanceService],
})
export class PerformanceModule {}
