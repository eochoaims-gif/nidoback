import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  FileVisibility, MediaKind, Prisma, PropertyStatus, VerificationStatus,
} from '../../../generated/prisma/client';
import { paginate, type Paginated } from '../../../common/dto/pagination.dto';
import { DomainEvents, PropertyCheckClosedEvent, PropertyReviewedEvent, PropertyStatusChangedByAdminEvent } from '../../../common/events/domain-events';
import { reportError } from '../../../common/monitoring/error-reporting';
import { SecurityEvents } from '../../../common/security/security-events.service';
import { OutboxService } from '../../outbox/outbox.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { FilesService } from '../../storage/files.service';
import type { PropertyFieldChange } from '../domain/live-edit.policy';
import { recordPropertyHistory, type PropertyHistoryAction } from '../domain/property-history';
import { currentNote, latestModeration, previousRejections, recordModeration, type PreviousRejection } from '../domain/property-moderation';
import { closeCheck, pendingCheckWhere, toPendingCheck } from '../domain/sensitive-changes';
import { isEditedSinceSuspension } from '../domain/suspended-edit';
import { countOf } from '../domain/property-type.rules';
import { PropertyStatusMachine } from '../domain/property-status.machine';
import { getCompletionPercentage, getSubmissionIssues } from '../domain/submission.policy';
import { primaryPrice, propertyInclude, PropertyMapper } from '../property.mapper';
import { buildAdminPropertiesOrderBy, buildAdminPropertiesWhere } from './admin-properties-query.builder';
import {
  BULK_MAX_ITEMS, type AdminPropertiesQueryDto, type AdminPropertyAction, type BulkActionDto, type BulkPreviewDto, type BulkSelectionDto,
  type ChangeAdminStatusDto, type CheckPropertyDto, type ReviewPropertyDto, type UpdateHighlightDto,
} from './admin-properties.dto';
import type {
  AdminPropertyDto, AdminPropertyListItemDto, AdminPropertyOwnerDto, AdminPropertyStatsDto, BulkPreviewResultDto, BulkResultDto, PropertyHistoryItemDto,
} from './admin-properties-response.dto';

const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_LIMIT = 100;

const ownerSelect = {
  id: true, email: true, name: true, phone: true,
  advertiser: { select: { kind: true, companyName: true, verificationStatus: true, planId: true, plan: { select: { videosPerListing: true } } } },
} satisfies Prisma.UserSelect;

const adminInclude = { ...propertyInclude, owner: { select: ownerSelect } } satisfies Prisma.PropertyInclude;

const listSelect = {
  id: true, slug: true, status: true, title: true, operation: true, propertyType: true, salePrice: true, rentPrice: true,
  city: true, neighborhood: true, postalCode: true, area: true, bedrooms: true, featured: true, badge: true, moderationLogs: latestModeration,
  publishedAt: true, expiresAt: true, createdAt: true, updatedAt: true,
  pendingCheckSince: true, pendingCheckReasons: true, editedSinceSuspension: true,
  // Solo para calcular el porcentaje de completado; no se devuelven.
  address: true, latitude: true, longitude: true, lotArea: true,
  detail: { select: { description: true, yearBuilt: true } }, contact: { select: { contactName: true, contactEmail: true } },
  media: { where: { kind: MediaKind.image }, orderBy: { position: 'asc' }, take: 1, include: { file: true } },
  owner: { select: ownerSelect },
} satisfies Prisma.PropertySelect;

type ListRow = Prisma.PropertyGetPayload<{ select: typeof listSelect }>;
type MediaCount = AdminPropertyListItemDto['mediaCount'];

const ACTIONS: Record<AdminPropertyAction, { from: PropertyStatus; to: PropertyStatus; history: PropertyHistoryAction }> = {
  approve: { from: PropertyStatus.in_review, to: PropertyStatus.published, history: 'approved' },
  reject: { from: PropertyStatus.in_review, to: PropertyStatus.rejected, history: 'rejected' },
  request_changes: { from: PropertyStatus.in_review, to: PropertyStatus.draft, history: 'changes_requested' },
  pause: { from: PropertyStatus.published, to: PropertyStatus.suspended, history: 'paused' },
  reactivate: { from: PropertyStatus.suspended, to: PropertyStatus.published, history: 'reactivated' },
};

interface ApplyOptions {
  note?: string;
  expectedUpdatedAt?: string;
  bulkId?: string;
}

/** Moderación de anuncios. Emite eventos que el módulo de notificaciones consume. */
@Injectable()
export class AdminPropertiesService {
  private readonly logger = new Logger(AdminPropertiesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mapper: PropertyMapper,
    private readonly outbox: OutboxService,
    private readonly files: FilesService,
    private readonly security: SecurityEvents,
  ) {}

  async list(query: AdminPropertiesQueryDto): Promise<Paginated<AdminPropertyListItemDto>> {
    const where = buildAdminPropertiesWhere(query);
    const [rows, total] = await Promise.all([
      this.prisma.property.findMany({
        where,
        orderBy: buildAdminPropertiesOrderBy(query.sortBy, query.sortOrder),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: listSelect,
      }),
      this.prisma.property.count({ where }),
    ]);
    const [counts, rejections] = await Promise.all([
      this.countMedia(rows.map((row) => row.id)),
      previousRejections(this.prisma, rows.filter((row) => row.status === PropertyStatus.in_review).map((row) => row.id)),
    ]);
    return paginate(rows.map((row) => this.toListItem(row, counts.get(row.id), rejections.get(row.id))), total, query.page, query.pageSize);
  }

  /** Indicadores globales, sin filtros. */
  async stats(): Promise<AdminPropertyStatsDto> {
    const [groups, pendingCheck] = await Promise.all([
      this.prisma.property.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.property.count({ where: pendingCheckWhere }),
    ]);
    const byStatus = Object.fromEntries(Object.values(PropertyStatus).map((status) => [status, 0])) as Record<PropertyStatus, number>;
    for (const group of groups) byStatus[group.status] = group._count._all;
    return { total: groups.reduce((sum, group) => sum + group._count._all, 0), byStatus, pendingCheck };
  }

  /** Archivo de un anuncio, también los documentos privados: cada acceso a uno privado queda registrado. */
  async openMedia(adminId: string, id: string, mediaId: string) {
    const media = await this.prisma.propertyMedia.findFirst({
      where: { id: mediaId, propertyId: id },
      include: { file: true, property: { select: { ownerId: true } } },
    });
    if (!media?.file) throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Archivo no encontrado.' });
    const stream = await this.files.open(media.file);
    if (media.file.visibility === FileVisibility.private) {
      this.security.record('property_document_viewed', { userId: media.property.ownerId, actorId: adminId, detail: `property=${id} media=${mediaId}` });
    }
    return { file: media.file, stream };
  }

  async findOne(id: string): Promise<AdminPropertyDto> {
    const property = await this.prisma.property.findUnique({ where: { id }, include: adminInclude });
    if (!property) throw notFound();
    return this.toAdmin(property);
  }

  async history(id: string): Promise<PropertyHistoryItemDto[]> {
    const property = await this.prisma.property.findUnique({
      where: { id },
      select: {
        history: {
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: HISTORY_LIMIT,
          include: { actor: { select: { id: true, name: true, role: true } } },
        },
      },
    });
    if (!property) throw notFound();
    return property.history.map((item) => ({
      id: item.id,
      action: item.action as PropertyHistoryAction,
      fromStatus: item.fromStatus,
      toStatus: item.toStatus,
      note: item.note,
      actor: item.actor,
      bulkId: item.bulkId,
      changes: item.changes as PropertyFieldChange[] | null,
      createdAt: item.createdAt.toISOString(),
    }));
  }

  review(adminId: string, id: string, dto: ReviewPropertyDto): Promise<AdminPropertyDto> {
    return this.applyAndLoad(adminId, id, dto.decision, dto);
  }

  changeStatus(adminId: string, id: string, dto: ChangeAdminStatusDto): Promise<AdminPropertyDto> {
    return this.applyAndLoad(adminId, id, dto.action, dto);
  }

  /** Da por comprobados los cambios sensibles; el precio actual pasa a ser la referencia. */
  async check(adminId: string, id: string, { expectedUpdatedAt }: CheckPropertyDto): Promise<AdminPropertyDto> {
    await this.prisma.$transaction(async (tx) => {
      const property = await tx.property.findUnique({
        where: { id }, select: { status: true, updatedAt: true, salePrice: true, rentPrice: true, pendingCheckSince: true, pendingCheckReasons: true },
      });
      if (!property) throw notFound();
      if (expectedUpdatedAt && new Date(expectedUpdatedAt).getTime() !== property.updatedAt.getTime()) throw stale();
      if (!toPendingCheck(property)) throw new ConflictException({ code: 'NOTHING_TO_CHECK', message: 'No hay cambios por comprobar.' });
      const { count } = await tx.property.updateMany({ where: { id, status: property.status, updatedAt: property.updatedAt }, data: closeCheck(property) });
      if (!count) throw stale();
      await recordPropertyHistory(tx, { propertyId: id, actorId: adminId, action: 'checked', fromStatus: property.status, toStatus: property.status });
      await this.outbox.enqueue(tx, DomainEvents.PropertyCheckClosed, new PropertyCheckClosedEvent(id));
    });
    this.outbox.dispatch();
    return this.findOne(id);
  }

  async updateHighlight(adminId: string, id: string, dto: UpdateHighlightDto): Promise<AdminPropertyDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.property.findUnique({ where: { id }, select: { featured: true } });
      if (!current) throw notFound();
      // Quitar o poner el destacado a mano anula la fecha de fin del comprado; guardarlo sin cambios la conserva.
      const changed = dto.featured !== undefined && dto.featured !== current.featured;
      const result = await tx.property.update({
        where: { id }, data: { featured: dto.featured, badge: dto.badge, ...(changed ? { featuredUntil: null } : {}) }, include: adminInclude,
      });
      if (result.featured !== current.featured) {
        await recordPropertyHistory(tx, {
          propertyId: id, actorId: adminId, action: result.featured ? 'featured' : 'unfeatured', fromStatus: result.status, toStatus: result.status,
        });
      }
      return result;
    });
    return this.toAdmin(updated);
  }

  // ───────── Acciones masivas ─────────

  async previewBulk(dto: BulkPreviewDto): Promise<BulkPreviewResultDto> {
    // Antes de contar: un cambio durante la consulta cuenta como posterior.
    const asOf = new Date().toISOString();
    const where = this.selectionWhere(dto.selection);
    const [matched, eligible] = await Promise.all([
      this.prisma.property.count({ where }),
      this.prisma.property.count({ where: { AND: [where, eligibleWhere(dto.action)] } }),
    ]);
    return { matched, eligible, asOf };
  }

  /** Una transacción por anuncio: los que no admiten la acción vuelven en `skipped` sin afectar al resto. */
  async runBulk(adminId: string, dto: BulkActionDto): Promise<BulkResultDto> {
    const rows = await this.prisma.property.findMany({
      where: this.selectionWhere(dto.selection),
      select: { id: true, updatedAt: true },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: BULK_MAX_ITEMS + 1,
    });
    if (rows.length > BULK_MAX_ITEMS) {
      throw new BadRequestException({ code: 'BULK_TOO_LARGE', message: `Máximo ${BULK_MAX_ITEMS} anuncios por operación.`, max: BULK_MAX_ITEMS });
    }
    if (dto.selection.mode === 'filter' && rows.length !== dto.expectedCount) {
      throw new ConflictException({ code: 'BULK_SCOPE_CHANGED', message: 'El número de anuncios seleccionados ha cambiado.', count: rows.length });
    }

    const found = new Set(rows.map((row) => row.id));
    const excluded = new Set(dto.selection.excludeIds);
    const result: BulkResultDto = {
      bulkId: randomUUID(),
      succeeded: [],
      // Seleccionados por id que ya no existen (los borró su anunciante).
      skipped: dto.selection.mode === 'ids'
        ? dto.selection.ids!.filter((id) => !found.has(id) && !excluded.has(id)).map((id) => ({ id, reason: 'property_not_found' }))
        : [],
    };
    const versions = new Map(Object.entries(dto.versions ?? {}));
    const asOf = dto.asOf === undefined ? null : new Date(dto.asOf);
    for (const { id, updatedAt } of rows) {
      try {
        if (asOf && updatedAt > asOf) throw stale();
        // Con `asOf`, tampoco puede cambiar entre esta lectura y su turno.
        const expectedUpdatedAt = versions.get(id) ?? (asOf ? updatedAt.toISOString() : undefined);
        await this.apply(adminId, id, dto.action, { note: dto.note, bulkId: result.bulkId, expectedUpdatedAt });
        result.succeeded.push(id);
      } catch (error) {
        result.skipped.push({ id, reason: this.skipReason(error, id) });
      }
    }
    if (result.succeeded.length) this.outbox.dispatch();
    return result;
  }

  private selectionWhere(selection: BulkSelectionDto): Prisma.PropertyWhereInput {
    const scope = selection.mode === 'ids' ? { id: { in: selection.ids! } } : buildAdminPropertiesWhere(selection.filter!);
    return selection.excludeIds?.length ? { AND: [scope, { id: { notIn: selection.excludeIds } }] } : scope;
  }

  private skipReason(error: unknown, id: string): string {
    if (error instanceof HttpException) {
      const { code } = error.getResponse() as { code?: string };
      if (code) return code.toLowerCase();
    }
    // Un fallo inesperado no debe ocultar lo que ya se aplicó en los demás anuncios.
    this.logger.error(`Acción masiva: falló el anuncio ${id}`, error instanceof Error ? error.stack : String(error));
    reportError(error, { method: 'POST', path: '/admin/properties/bulk' });
    return 'server_error';
  }

  // ───────── Transiciones ─────────

  private async applyAndLoad(adminId: string, id: string, action: AdminPropertyAction, options: ApplyOptions): Promise<AdminPropertyDto> {
    await this.apply(adminId, id, action, options);
    this.outbox.dispatch();
    return this.findOne(id);
  }

  /** Cambio de estado, historial y evento se confirman juntos (Transactional Outbox). */
  private apply(adminId: string, id: string, action: AdminPropertyAction, options: ApplyOptions): Promise<void> {
    return this.prisma.$transaction((tx) => this.applyIn(tx, adminId, id, action, options));
  }

  /** Suspende dentro de una transacción ajena (denuncias). Quien llama despacha el outbox al confirmar. */
  suspendIn(tx: Prisma.TransactionClient, adminId: string, id: string, note: string): Promise<void> {
    return this.applyIn(tx, adminId, id, 'pause', { note });
  }

  private async applyIn(tx: Prisma.TransactionClient, adminId: string, id: string, action: AdminPropertyAction, options: ApplyOptions): Promise<void> {
    const { to, history } = ACTIONS[action];
    const note = action === 'approve' ? null : options.note || null;
    const property = await tx.property.findUnique({
      where: { id },
      select: {
        ownerId: true, title: true, status: true, operation: true, updatedAt: true, expiresAt: true,
        salePrice: true, rentPrice: true, pendingCheckSince: true, editedSinceSuspension: true,
        owner: { select: { blockedAt: true, advertiser: { select: { verificationStatus: true, plan: { select: { durationDays: true } } } } } },
      },
    });
    if (!property) throw notFound();
    if (options.expectedUpdatedAt && new Date(options.expectedUpdatedAt).getTime() !== property.updatedAt.getTime()) throw stale();

    const now = new Date();
    const expired = action === 'reactivate' && property.expiresAt !== null && property.expiresAt <= now;
    if (expired || ACTIONS[action].from !== property.status || !PropertyStatusMachine.canTransition(property.status, to, 'admin', property.operation)) {
      throw new ConflictException({
        code: 'INVALID_STATUS_TRANSITION',
        message: expired ? 'El anuncio ha vencido.' : `No se puede aplicar "${action}" a un anuncio en estado ${property.status}.`,
      });
    }
    if (action === 'reactivate' && property.editedSinceSuspension) {
      throw new ConflictException({ code: 'EDITED_SINCE_SUSPENSION', message: 'El anunciante lo cambió después de la suspensión: debe pasar por revisión.' });
    }
    const suspended = property.owner.advertiser?.verificationStatus === VerificationStatus.suspended;
    if (action === 'reactivate' && (property.owner.blockedAt || suspended)) {
      throw new ConflictException({ code: 'OWNER_NOT_ACTIVE', message: 'El anunciante está bloqueado o suspendido.' });
    }

    const durationDays = property.owner.advertiser?.plan?.durationDays ?? null;
    const data: Prisma.PropertyUpdateManyMutationInput = { status: to };
    if (action === 'approve') {
      data.publishedAt = now;
      data.expiresAt = durationDays ? new Date(now.getTime() + durationDays * DAY_MS) : null;
    }
    // Quien lo publica da por bueno su precio; suspenderlo solo cierra lo pendiente.
    if (to === PropertyStatus.published) Object.assign(data, closeCheck(property));
    if (action === 'reject') data.editedSinceRejection = false;
    if (action === 'pause') Object.assign(data, closeCheck(), { editedSinceSuspension: false });
    // La condición impide pisar un cambio simultáneo de otro administrador o del anunciante.
    const { count } = await tx.property.updateMany({ where: { id, status: property.status, updatedAt: property.updatedAt }, data });
    if (!count) throw stale();

    await recordPropertyHistory(tx, {
      propertyId: id, actorId: adminId, action: history, fromStatus: property.status, toStatus: to, note, bulkId: options.bulkId,
    });
    // Al aprobar o reactivar no queda observación; en los demás casos es el motivo que ve el anunciante.
    await recordModeration(tx, { propertyId: id, status: to, note: action === 'reactivate' ? null : note, reviewerId: adminId });
    if (property.pendingCheckSince && data.pendingCheckSince === null) {
      await this.outbox.enqueue(tx, DomainEvents.PropertyCheckClosed, new PropertyCheckClosedEvent(id));
    }
    if (action === 'pause' || action === 'reactivate') {
      await this.outbox.enqueue(tx, DomainEvents.PropertyStatusChangedByAdmin, new PropertyStatusChangedByAdminEvent(id, property.ownerId, property.title, action, note));
    } else {
      await this.outbox.enqueue(tx, DomainEvents.PropertyReviewed, new PropertyReviewedEvent(id, property.ownerId, property.title, action, to, note));
    }
  }

  // ───────── Vistas ─────────

  /** Una sola consulta por página (sin N+1). */
  private async countMedia(propertyIds: string[]): Promise<Map<string, MediaCount>> {
    const counts = new Map<string, MediaCount>();
    if (!propertyIds.length) return counts;
    const groups = await this.prisma.propertyMedia.groupBy({ by: ['propertyId', 'kind'], where: { propertyId: { in: propertyIds } }, _count: { _all: true } });
    for (const group of groups) {
      const count = counts.get(group.propertyId) ?? { images: 0, videos: 0, documents: 0 };
      count[MEDIA_COUNT_KEY[group.kind]] = group._count._all;
      counts.set(group.propertyId, count);
    }
    return counts;
  }

  private toListItem(row: ListRow, mediaCount: MediaCount = { images: 0, videos: 0, documents: 0 }, previousRejection: PreviousRejection | null = null): AdminPropertyListItemDto {
    const [image] = row.media;
    const completionInput = {
      ...row,
      description: row.detail?.description ?? '', yearBuilt: row.detail?.yearBuilt ?? null,
      contactName: row.contact?.contactName ?? '', contactEmail: row.contact?.contactEmail ?? '',
    };
    return {
      id: row.id,
      slug: row.slug,
      status: row.status,
      availableTransitions: PropertyStatusMachine.adminTransitions(row),
      title: row.title,
      operation: row.operation,
      propertyType: row.propertyType,
      price: primaryPrice(row),
      salePrice: row.salePrice,
      rentPrice: row.rentPrice,
      city: row.city,
      neighborhood: row.neighborhood,
      postalCode: row.postalCode,
      area: row.area,
      bedrooms: countOf('bedrooms', row.bedrooms, row.propertyType),
      featured: row.featured,
      badge: row.badge,
      thumbnailUrl: image ? (image.file ? this.files.urlFor(image.file) : image.externalUrl) : null,
      mediaCount,
      completion: { percentage: getCompletionPercentage(getSubmissionIssues(completionInput, mediaCount.images)) },
      moderationNote: currentNote(row.moderationLogs),
      publishedAt: row.publishedAt?.toISOString() ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      pendingCheck: toPendingCheck(row),
      editedSinceSuspension: isEditedSinceSuspension(row),
      previousRejection,
      owner: toOwnerDto(row.owner),
    };
  }

  private async toAdmin(property: Prisma.PropertyGetPayload<{ include: typeof adminInclude }>): Promise<AdminPropertyDto> {
    const rejections = await previousRejections(this.prisma, property.status === PropertyStatus.in_review ? [property.id] : []);
    return {
      ...this.mapper.toOwner(property),
      availableTransitions: PropertyStatusMachine.adminTransitions(property),
      pendingCheck: toPendingCheck(property),
      editedSinceSuspension: isEditedSinceSuspension(property),
      previousRejection: rejections.get(property.id) ?? null,
      owner: { ...toOwnerDto(property.owner), phone: property.owner.phone },
    };
  }
}

const MEDIA_COUNT_KEY = { image: 'images', video: 'videos', document: 'documents' } as const satisfies Record<MediaKind, keyof MediaCount>;

/** Mismas condiciones que `apply`, en una consulta (vista previa). */
function eligibleWhere(action: AdminPropertyAction): Prisma.PropertyWhereInput {
  const status = ACTIONS[action].from;
  if (action !== 'reactivate') return { status };
  return {
    status,
    editedSinceSuspension: false,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    owner: { blockedAt: null, OR: [{ advertiser: null }, { advertiser: { verificationStatus: { not: VerificationStatus.suspended } } }] },
  };
}

function toOwnerDto(owner: Prisma.UserGetPayload<{ select: typeof ownerSelect }>): AdminPropertyOwnerDto {
  return {
    id: owner.id,
    name: owner.name,
    email: owner.email,
    kind: owner.advertiser?.kind ?? null,
    companyName: owner.advertiser?.companyName ?? '',
    verificationStatus: owner.advertiser?.verificationStatus ?? null,
    planId: owner.advertiser?.planId ?? null,
  };
}

const notFound = () => new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
const stale = () => new ConflictException({ code: 'STALE_PROPERTY', message: 'El anuncio cambió mientras lo revisaba. Vuelva a cargarlo.' });
