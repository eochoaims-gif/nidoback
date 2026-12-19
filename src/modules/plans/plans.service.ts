import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { toPlanDto, type PlanDto, type UpdatePlanDto } from './dto/plans.dto';
import { DEFAULT_PLANS, LEGACY_PLAN_IDS } from './plan-defaults';

@Injectable()
export class PlansService {
  constructor(private readonly prisma: PrismaService) {}

  async findActive(): Promise<PlanDto[]> {
    const plans = await this.prisma.plan.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } });
    return plans.map(toPlanDto);
  }

  async findAll(): Promise<PlanDto[]> {
    const plans = await this.prisma.plan.findMany({ orderBy: { sortOrder: 'asc' } });
    return plans.map(toPlanDto);
  }

  async update(id: string, dto: UpdatePlanDto): Promise<PlanDto> {
    const exists = await this.prisma.plan.findUnique({ where: { id }, select: { id: true, mode: true } });
    if (!exists) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan no encontrado.' });
    const mode = dto.mode ?? exists.mode;
    const plan = await this.prisma.plan.update({
      where: { id },
      data: {
        ...dto,
        // Un plan mensual no tiene duración fija.
        durationDays: dto.mode === 'monthly' ? null : dto.durationDays,
        // El precio anual solo existe en planes mensuales.
        yearlyPriceCHF: mode === 'one_time' ? null : dto.yearlyPriceCHF,
      },
    });
    return toPlanDto(plan);
  }

  /** Restablece el catálogo inicial (equivale a `resetEditablePricingPlans`). */
  async resetDefaults(): Promise<PlanDto[]> {
    await this.prisma.$transaction(
      DEFAULT_PLANS.map((plan) =>
        this.prisma.plan.upsert({
          where: { id: plan.id },
          create: { ...plan, featureKeys: [...plan.featureKeys] },
          update: { ...plan, featureKeys: [...plan.featureKeys] },
        }),
      ),
    );
    return this.findAll();
  }

  normalizeId(id: string): string {
    return LEGACY_PLAN_IDS[id] ?? id;
  }
}
