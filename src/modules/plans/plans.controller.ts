import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../../generated/prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PlanDto, UpdatePlanDto } from './dto/plans.dto';
import { PlansService } from './plans.service';

@ApiTags('plans')
@Controller('plans')
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  /** Planes activos para la landing de anunciantes y el onboarding. */
  @Public()
  @Get()
  @ApiOkResponse({ type: [PlanDto] })
  findActive(): Promise<PlanDto[]> {
    return this.plans.findActive();
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/plans')
export class AdminPlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  @ApiOkResponse({ type: [PlanDto] })
  findAll(): Promise<PlanDto[]> {
    return this.plans.findAll();
  }

  @Patch(':id')
  @ApiOkResponse({ type: PlanDto })
  update(@Param('id') id: string, @Body() dto: UpdatePlanDto): Promise<PlanDto> {
    return this.plans.update(id, dto);
  }

  @Post('reset')
  @ApiOkResponse({ type: [PlanDto] })
  reset(): Promise<PlanDto[]> {
    return this.plans.resetDefaults();
  }
}
