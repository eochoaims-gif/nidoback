import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, PlanMode } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { toPlanDto, type CreatePlanDto, type PlanDto, type UpdatePlanDto } from './dto/plans.dto';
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

  async create(dto: CreatePlanDto): Promise<PlanDto> {
    const taken = LEGACY_PLAN_IDS[dto.id] || (await this.prisma.plan.findUnique({ where: { id: dto.id }, select: { id: true } }));
    if (taken) throw new ConflictException({ code: 'PLAN_ID_TAKEN', message: 'Ya existe un plan con ese identificador.' });
    const last = await this.prisma.plan.aggregate({ _max: { sortOrder: true } });
    try {
      const plan = await this.prisma.plan.create({
        data: {
          id: dto.id,
          priceCHF: dto.priceCHF,
          yearlyPriceCHF: dto.mode === PlanMode.monthly ? (dto.yearlyPriceCHF ?? null) : null,
          maxActiveListings: dto.maxActiveListings,
          videosPerListing: dto.videosPerListing ?? null,
          mode: dto.mode,
          durationDays: dto.mode === PlanMode.monthly ? null : (dto.durationDays ?? null),
          featured: dto.featured ?? false,
          active: dto.active ?? true,
          sortOrder: dto.sortOrder ?? (last._max.sortOrder ?? 0) + 1,
          featureKeys: [],
          builtIn: false,
          content: dto.content as unknown as Prisma.InputJsonValue,
        },
      });
      return toPlanDto(plan);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'PLAN_ID_TAKEN', message: 'Ya existe un plan con ese identificador.' });
      }
      throw error;
    }
  }

  /**
   * Borra un plan creado por el admin que nadie tiene asignado. Los del catálogo inicial (409 plan_builtin)
   * y los que tienen anunciantes (409 plan_in_use) solo se archivan con PATCH { active: false }.
   */
  async remove(id: string): Promise<void> {
    const plan = await this.prisma.plan.findUnique({ where: { id }, select: { builtIn: true, _count: { select: { advertisers: true } } } });
    if (!plan) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan no encontrado.' });
    if (plan.builtIn) {
      throw new ConflictException({ code: 'PLAN_BUILTIN', message: 'Los planes del catálogo inicial no se borran: archívelo (active=false).' });
    }
    if (plan._count.advertisers > 0) {
      throw new ConflictException({
        code: 'PLAN_IN_USE',
        message: 'Hay anunciantes con este plan: archívelo (active=false) o asígneles otro plan.',
        advertisers: plan._count.advertisers,
      });
    }
    await this.prisma.plan.delete({ where: { id } });
  }

  async update(id: string, dto: UpdatePlanDto): Promise<PlanDto> {
    const exists = await this.prisma.plan.findUnique({ where: { id }, select: { id: true, mode: true, builtIn: true } });
    if (!exists) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan no encontrado.' });
    if (dto.content === null && !exists.builtIn) {
      throw new UnprocessableEntityException({ code: 'PLAN_CONTENT_REQUIRED', message: 'Un plan creado por el administrador necesita sus textos.' });
    }
    const mode = dto.mode ?? exists.mode;
    const { content, ...fields } = dto;
    const plan = await this.prisma.plan.update({
      where: { id },
      data: {
        ...fields,
        content: content === undefined ? undefined : content === null ? Prisma.DbNull : (content as unknown as Prisma.InputJsonValue),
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
          update: { ...plan, featureKeys: [...plan.featureKeys], content: Prisma.DbNull },
        }),
      ),
    );
    return this.findAll();
  }

  normalizeId(id: string): string {
    return LEGACY_PLAN_IDS[id] ?? id;
  }
}
