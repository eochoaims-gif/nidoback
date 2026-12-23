import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminSecurityEventsController } from './admin-security-events.controller';
import { AdminStatsController } from './admin-stats.controller';
import { AdminTeamController } from './admin-team.controller';
import { AdminTeamService } from './admin-team.service';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminStatsController, AdminUsersController, AdminTeamController, AdminSecurityEventsController],
  providers: [AdminUsersService, AdminTeamService],
})
export class AdminModule {}
