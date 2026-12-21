import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PropertyStatus } from '../../../generated/prisma/client';
import { paginate, type Paginated } from '../../../common/dto/pagination.dto';
import { DomainEvents, PropertyReviewedEvent } from '../../../common/events/domain-events';
import { OutboxService } from '../../outbox/outbox.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { PropertyStatusMachine } from '../domain/property-status.machine';
import { propertyInclude, PropertyMapper, type OwnerPropertyDto } from '../property.mapper';
import type { AdminPropertiesQueryDto, ReviewPropertyDto, UpdateHighlightDto } from './admin-properties.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

export type AdminPropertyDto = OwnerPropertyDto & { owner: { id: string; email: string; name: string } };

const adminInclude = { ...propertyInclude, owner: { select: { id: true, email: true, name: true, phone: true, advertiser: { select: { kind: true, companyName: true } } } } } satisfies Prisma.PropertyInclude;

/** Moderación de anuncios. Emite eventos que el módulo de notificaciones consume. */
@Injectable()
export class AdminPropertiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mapper: PropertyMapper,
    private readonly outbox: OutboxService,
  ) {}

  async list(query: AdminPropertiesQueryDto): Promise<Paginated<AdminPropertyDto>> {
    const where: Prisma.PropertyWhereInput = {
      ...(query.status?.length ? { status: { in: query.status } } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { city: { contains: query.q, mode: 'insensitive' } },
              { owner: { email: { contains: query.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.property.findMany({
        where,
        // La cola de revisión se atiende por orden de llegada.
        orderBy: [{ updatedAt: query.status?.includes(PropertyStatus.in_review) ? 'asc' : 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: adminInclude,
      }),
      this.prisma.property.count({ where }),
    ]);
    return paginate(items.map((item) => this.toAdmin(item)), total, query.page, query.pageSize);
  }

  async findOne(id: string): Promise<AdminPropertyDto> {
    const property = await this.prisma.property.findUnique({ where: { id }, include: adminInclude });
    if (!property) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
    return this.toAdmin(property);
  }

  async review(id: string, dto: ReviewPropertyDto): Promise<AdminPropertyDto> {
    const property = await this.prisma.property.findUnique({
      where: { id },
      include: { owner: { select: { advertiser: { select: { plan: { select: { durationDays: true } } } } } } },
    });
    if (!property) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });

    const target = { approve: PropertyStatus.published, reject: PropertyStatus.rejected, request_changes: PropertyStatus.draft }[dto.decision];
    if (!PropertyStatusMachine.canTransition(property.status, target, 'admin', property.operation)) {
      throw new ConflictException({ code: 'INVALID_STATUS_TRANSITION', message: 'Solo se pueden revisar anuncios en revisión.' });
    }

    const now = new Date();
    const durationDays = property.owner.advertiser?.plan?.durationDays ?? null;
    // El cambio de estado y su evento se confirman juntos (Transactional Outbox).
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.property.update({
        where: { id },
        data:
          dto.decision === 'approve'
            ? { status: target, moderationNote: null, publishedAt: now, expiresAt: durationDays ? new Date(now.getTime() + durationDays * DAY_MS) : null }
            : { status: target, moderationNote: dto.note ?? null },
        include: adminInclude,
      });
      await this.outbox.enqueue(
        tx,
        DomainEvents.PropertyReviewed,
        new PropertyReviewedEvent(result.id, result.ownerId, result.title, dto.decision, result.status, dto.decision === 'approve' ? null : dto.note ?? null),
      );
      return result;
    });
    this.outbox.dispatch();
    return this.toAdmin(updated);
  }

  async updateHighlight(id: string, dto: UpdateHighlightDto): Promise<AdminPropertyDto> {
    const updated = await this.prisma.property.update({ where: { id }, data: dto, include: adminInclude });
    return this.toAdmin(updated);
  }

  private toAdmin(property: Prisma.PropertyGetPayload<{ include: typeof adminInclude }>): AdminPropertyDto {
    return {
      ...this.mapper.toOwner(property, 'admin'),
      owner: { id: property.owner.id, email: property.owner.email, name: property.owner.name },
    };
  }
}
