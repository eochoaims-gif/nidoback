import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, ServiceKind } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { type AdminServiceDto, type CreateServiceDto, type SellableService, toAdminServiceDto, type UpdateServiceDto } from './services.dto';

/** Por debajo no daría tiempo a avisar otra vez del vencimiento (7 días antes). */
export const MIN_RENEWAL_DAYS = 7;

const withCount = { _count: { select: { orders: true } } } as const;

/** Catálogo de servicios (extras de pago). */
@Injectable()
export class ServicesService {
  constructor(private readonly prisma: PrismaService) {}

  async findSellable(): Promise<SellableService[]> {
    const services = await this.prisma.service.findMany({
      where: { active: true, priceCHF: { not: null }, durationDays: { not: null } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return services as SellableService[];
  }

  async getSellable(id: string): Promise<SellableService> {
    const service = await this.prisma.service.findUnique({ where: { id } });
    if (!service?.active || service.priceCHF === null || service.durationDays === null) throw notFound();
    return service as SellableService;
  }

  async findAll(): Promise<AdminServiceDto[]> {
    const services = await this.prisma.service.findMany({ include: withCount, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
    return services.map(toAdminServiceDto);
  }

  async create(dto: CreateServiceDto): Promise<AdminServiceDto> {
    assertValid(dto.kind, { active: dto.active ?? false, priceCHF: dto.priceCHF ?? null, durationDays: dto.durationDays ?? null });
    await this.assertPlans(dto.planIds);
    const last = await this.prisma.service.aggregate({ _max: { sortOrder: true } });
    try {
      const { content, ...fields } = dto;
      const service = await this.prisma.service.create({
        data: { ...fields, sortOrder: dto.sortOrder ?? Math.min((last._max.sortOrder ?? 0) + 1, 1000), content: content as unknown as Prisma.InputJsonValue },
        include: withCount,
      });
      return toAdminServiceDto(service);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'SERVICE_ID_TAKEN', message: 'Ya existe un servicio con ese identificador.' });
      }
      throw error;
    }
  }

  /** Los pedidos ya hechos no cambian: guardan su precio, duración y textos. */
  async update(id: string, dto: UpdateServiceDto): Promise<AdminServiceDto> {
    await this.assertPlans(dto.planIds);
    return this.prisma.$transaction(async (tx) => {
      // Bloqueo: dos cambios a la vez no pueden dejar activo un servicio sin precio.
      await tx.$queryRaw`SELECT 1 FROM "Service" WHERE "id" = ${id} FOR UPDATE`;
      const current = await tx.service.findUnique({ where: { id } });
      if (!current) throw notFound();
      const { content, ...fields } = dto;
      assertValid(current.kind, {
        active: dto.active ?? current.active,
        priceCHF: dto.priceCHF === undefined ? current.priceCHF : dto.priceCHF,
        durationDays: dto.durationDays === undefined ? current.durationDays : dto.durationDays,
      });
      const service = await tx.service.update({
        where: { id },
        data: { ...fields, ...(content ? { content: content as unknown as Prisma.InputJsonValue } : {}) },
        include: withCount,
      });
      return toAdminServiceDto(service);
    });
  }

  async remove(id: string): Promise<void> {
    const service = await this.prisma.service.findUnique({ where: { id }, include: withCount });
    if (!service) throw notFound();
    // La condición evita borrar un servicio que alguien acaba de pedir.
    const { count } = await this.prisma.service.deleteMany({ where: { id, orders: { none: {} } } });
    if (!count) {
      throw new ConflictException({ code: 'SERVICE_IN_USE', message: 'Tiene pedidos: archívelo (active=false).', orders: service._count.orders });
    }
  }

  private async assertPlans(planIds: string[] | undefined): Promise<void> {
    if (!planIds?.length) return;
    const found = new Set((await this.prisma.plan.findMany({ where: { id: { in: planIds } }, select: { id: true } })).map(({ id }) => id));
    const unknown = planIds.filter((id) => !found.has(id));
    if (unknown.length) throw new UnprocessableEntityException({ code: 'UNKNOWN_PLAN', message: 'Hay planes que no existen.', planIds: unknown });
  }
}

function assertValid(kind: ServiceKind, values: { active: boolean; priceCHF: number | null; durationDays: number | null }): void {
  if (kind === ServiceKind.listing_renewal && values.durationDays !== null && values.durationDays < MIN_RENEWAL_DAYS) {
    throw new UnprocessableEntityException({ code: 'INVALID_DURATION', message: `Una renovación dura al menos ${MIN_RENEWAL_DAYS} días.`, min: MIN_RENEWAL_DAYS });
  }
  const missing = (['priceCHF', 'durationDays'] as const).filter((field) => values[field] === null);
  if (values.active && missing.length) {
    throw new UnprocessableEntityException({ code: 'SERVICE_INCOMPLETE', message: 'Defina el precio y la duración antes de activarlo.', missing });
  }
}

const notFound = () => new NotFoundException({ code: 'SERVICE_NOT_FOUND', message: 'Servicio no encontrado.' });
