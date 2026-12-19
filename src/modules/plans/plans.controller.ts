import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '../../generated/prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CreatePlanDto, PlanDto, UpdatePlanDto } from './dto/plans.dto';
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

  @Post()
  @ApiOperation({ summary: 'Crea un plan. 409 plan_id_taken si el id ya existe.' })
  @ApiCreatedResponse({ type: PlanDto })
  create(@Body() dto: CreatePlanDto): Promise<PlanDto> {
    return this.plans.create(dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Borra un plan sin anunciantes. 409 plan_builtin o plan_in_use { advertisers }: archívelo con PATCH { active: false }.' })
  remove(@Param('id') id: string): Promise<void> {
    return this.plans.remove(id);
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
