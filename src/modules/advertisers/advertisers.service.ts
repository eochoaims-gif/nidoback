import { ConflictException, HttpException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { AdvertiserKind, DocumentKind, Prisma, Role, VerificationStatus } from '../../generated/prisma/client';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { DomainEvents, PropertyCheckClosedEvent, VerificationReviewedEvent } from '../../common/events/domain-events';
import { reportError } from '../../common/monitoring/error-reporting';
import { SecurityEvents } from '../../common/security/security-events.service';
import { OutboxService } from '../outbox/outbox.service';
import { countPropertiesByOwner, type OwnerPropertyCounts } from '../properties/domain/property-counts';
import { suspendPublishedByAdmin } from '../properties/domain/property-history';
import { PrismaService } from '../../prisma/prisma.service';
import { AdvertiserEligibilityService } from '../properties/advertiser-eligibility.service';
import { PlansService } from '../plans/plans.service';
import { FilesService, type StoredFileDto } from '../storage/files.service';
import { UploadPolicies } from '../storage/upload-policies';
import {
  WITHOUT_PLAN, type AdminAdvertisersFilterDto, type AdminAdvertiserSortField, type AdminAdvertisersQueryDto, type QuotaDto,
  type ReviewVerificationDto, type UpdateAdvertiserDto,
} from './dto/advertiser.dto';
import {
  ADVERTISER_FIELDS, EDITABLE_VERIFICATION_STATUSES, getVerificationIssues, requiredDocuments,
  type AdvertiserField, type VerificationErrorField, type VerificationIssue,
} from './verification.policy';

const profileInclude = {
  documents: { include: { file: true } },
  history: { orderBy: { createdAt: 'asc' }, take: 50 },
} satisfies Prisma.AdvertiserProfileInclude;
type ProfileWithRelations = Prisma.AdvertiserProfileGetPayload<{ include: typeof profileInclude }>;

/** Misma forma que `AdvertiserDemoState` del frontend, más datos calculados por el servidor. */
export interface AdvertiserStateDto {
  kind: ProfileWithRelations['kind'];
  fields: Record<AdvertiserField, string>;
  documents: Record<DocumentKind, boolean>;
  documentFiles: { kind: DocumentKind; file: StoredFileDto }[];
  requiredDocuments: DocumentKind[];
  acceptedDeclaration: boolean;
  verification: {
    status: VerificationStatus;
    submittedAt: string | null;
    feedback: string;
    history: { status: VerificationStatus; date: string; note: string }[];
  };
  plan: { id: string | null; selectedAt: string | null };
  issues: Partial<Record<VerificationErrorField, VerificationIssue>>;
  editable: boolean;
  /** true si la llamada convirtió al usuario en anunciante: el cliente debe llamar a /auth/refresh. */
  roleChanged?: boolean;
}

export type AdminAdvertiserDto = AdvertiserStateDto & OwnerPropertyCounts & {
  userId: string;
  user: { email: string; name: string };
  /** Alta del perfil de anunciante. */
  createdAt: string;
  updatedAt: string;
};

export interface AdminAdvertiserStatsDto {
  total: number;
  byStatus: Record<VerificationStatus, number>;
  byKind: Record<AdvertiserKind, number>;
  /** Aún no han elegido el tipo de anunciante. */
  withoutKind: number;
  withoutPlan: number;
}

export interface BulkAssignPlanResultDto {
  updated: number;
  failed: { userId: string; code: string }[];
}

const adminInclude = { ...profileInclude, user: { select: { email: true, name: true } } } satisfies Prisma.AdvertiserProfileInclude;
type AdminProfile = Prisma.AdvertiserProfileGetPayload<{ include: typeof adminInclude }>;

const DECISION_RULES: Record<ReviewVerificationDto['decision'], { from: VerificationStatus[]; to: VerificationStatus; note: string }> = {
  approve: { from: [VerificationStatus.in_review, VerificationStatus.suspended], to: VerificationStatus.approved, note: 'approved' },
  reject: { from: [VerificationStatus.in_review], to: VerificationStatus.rejected, note: 'rejected' },
  request_changes: { from: [VerificationStatus.in_review], to: VerificationStatus.changes_requested, note: 'changes_requested' },
  suspend: { from: [VerificationStatus.approved], to: VerificationStatus.suspended, note: 'suspended' },
};

@Injectable()
export class AdvertisersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly plans: PlansService,
    private readonly eligibility: AdvertiserEligibilityService,
    private readonly outbox: OutboxService,
    private readonly security: SecurityEvents,
  ) {}

  // ───────── Anunciante ─────────

  async getState(userId: string): Promise<AdvertiserStateDto> {
    const profile = await this.prisma.advertiserProfile.findUnique({ where: { userId }, include: profileInclude });
    if (profile) return this.toState(profile);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, name: true } });
    return this.emptyState(user.email, user.name);
  }

  async update(userId: string, dto: UpdateAdvertiserDto): Promise<AdvertiserStateDto> {
    const { profile, roleChanged } = await this.ensureProfile(userId);
    this.assertEditable(profile.verificationStatus);
    const updated = await this.prisma.advertiserProfile.update({
      where: { id: profile.id },
      data: {
        kind: dto.kind,
        ...dto.fields,
        acceptedDeclaration: dto.acceptedDeclaration,
        verificationStatus: profile.verificationStatus === VerificationStatus.not_started ? VerificationStatus.draft : undefined,
      },
      include: profileInclude,
    });
    return { ...this.toState(updated), ...(roleChanged ? { roleChanged } : {}) };
  }

  /** Sube (o reemplaza) el documento de un tipo. Se guarda como archivo privado. */
  async uploadDocument(userId: string, kind: DocumentKind, upload: Express.Multer.File | undefined): Promise<AdvertiserStateDto> {
    const { profile, roleChanged } = await this.ensureProfile(userId);
    this.assertEditable(profile.verificationStatus);
    const file = await this.files.store(userId, upload, UploadPolicies.verificationDocument);
    const previous = profile.documents.find((document) => document.kind === kind);
    try {
      await this.prisma.verificationDocument.upsert({
        where: { profileId_kind: { profileId: profile.id, kind } },
        create: { profileId: profile.id, kind, fileId: file.id },
        update: { fileId: file.id },
      });
    } catch (error) {
      await this.files.remove(file);
      throw error;
    }
    if (previous) await this.files.remove(previous.file);
    return { ...(await this.getState(userId)), ...(roleChanged ? { roleChanged } : {}) };
  }

  async removeDocument(userId: string, kind: DocumentKind): Promise<AdvertiserStateDto> {
    const profile = await this.requireProfile(userId);
    this.assertEditable(profile.verificationStatus);
    const document = profile.documents.find((item) => item.kind === kind);
    if (document) await this.files.remove(document.file);
    return this.getState(userId);
  }

  /** Documento de identidad abierto por administración: cada acceso queda registrado. */
  async adminOpenDocument(adminId: string, userId: string, kind: DocumentKind) {
    const document = await this.openDocument(userId, kind);
    this.security.record('identity_document_viewed', { userId, actorId: adminId, detail: `kind=${kind}` });
    return document;
  }

  async openDocument(userId: string, kind: DocumentKind) {
    const profile = await this.requireProfile(userId);
    const document = profile.documents.find((item) => item.kind === kind);
    if (!document) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Documento no encontrado.' });
    return { file: document.file, stream: await this.files.open(document.file) };
  }

  async submit(userId: string): Promise<AdvertiserStateDto> {
    const profile = await this.requireProfile(userId);
    this.assertEditable(profile.verificationStatus);
    const issues = this.toState(profile).issues;
    if (Object.keys(issues).length) {
      throw new UnprocessableEntityException({ code: 'VERIFICATION_INCOMPLETE', message: 'La solicitud está incompleta.', issues });
    }
    const updated = await this.prisma.advertiserProfile.update({
      where: { id: profile.id },
      data: {
        verificationStatus: VerificationStatus.in_review,
        submittedAt: new Date(),
        feedback: '',
        history: { create: { status: VerificationStatus.in_review, note: 'submitted' } },
      },
      include: profileInclude,
    });
    return this.toState(updated);
  }

  /** Cupo actual del anunciante (lo mismo que comprueba el envío a revisión). */
  async quota(userId: string): Promise<QuotaDto> {
    const { plan, limit, used, remaining } = await this.eligibility.quota(userId);
    return { planId: plan?.id ?? null, planActive: plan?.active ?? false, limit, used, remaining };
  }

  /** Selección de plan (sin cobro: las tarifas son demostrativas). */
  async selectPlan(userId: string, planId: string): Promise<AdvertiserStateDto> {
    const { profile, roleChanged } = await this.ensureProfile(userId);
    const plan = await this.assignablePlan(userId, planId);
    const updated = await this.prisma.advertiserProfile.update({
      where: { id: profile.id },
      data: { planId: plan.id, planSelectedAt: new Date() },
      include: profileInclude,
    });
    return { ...this.toState(updated), ...(roleChanged ? { roleChanged } : {}) };
  }

  /** Plan activo y con cupo suficiente para los anuncios que el anunciante ya tiene activos. */
  private async assignablePlan(userId: string, planId: string) {
    const plan = await this.prisma.plan.findUnique({ where: { id: this.plans.normalizeId(planId) } });
    if (!plan?.active) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan no disponible.' });
    const { plan: current, limit: currentLimit, used } = await this.eligibility.quota(userId);
    // Las plazas adicionales compradas se conservan al cambiar de plan.
    const limit = plan.maxActiveListings + (current ? currentLimit - current.maxActiveListings : 0);
    if (used > limit) {
      throw new ConflictException({ code: 'PLAN_LIMIT_EXCEEDED', message: 'Tiene más anuncios activos de los que permite este plan.', used, limit });
    }
    return plan;
  }

  // ───────── Administración ─────────

  /** El administrador asigna o cambia el plan de un anunciante existente (mismas reglas, sin cobro). */
  async adminAssignPlan(adminId: string, userId: string, planId: string): Promise<AdminAdvertiserDto> {
    await this.setPlan(adminId, userId, planId);
    return this.adminFindOne(userId);
  }

  /** Cada anunciante se comprueba por separado: los que no pueden recibir el plan vuelven en `failed`. */
  async adminBulkAssignPlan(adminId: string, userIds: string[], planId: string): Promise<BulkAssignPlanResultDto> {
    const plan = await this.prisma.plan.findUnique({ where: { id: this.plans.normalizeId(planId) }, select: { active: true } });
    if (!plan?.active) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan no disponible.' });
    const result: BulkAssignPlanResultDto = { updated: 0, failed: [] };
    for (const userId of userIds) {
      try {
        await this.setPlan(adminId, userId, planId);
        result.updated++;
      } catch (error) {
        const code = error instanceof HttpException ? (error.getResponse() as { code?: string }).code : undefined;
        // Un fallo inesperado no debe ocultar lo que ya se aplicó a los demás.
        if (!code) reportError(error, { method: 'POST', path: '/admin/advertisers/bulk/plan' });
        result.failed.push({ userId, code: code?.toLowerCase() ?? 'server_error' });
      }
    }
    return result;
  }

  private async setPlan(adminId: string, userId: string, planId: string): Promise<void> {
    const profile = await this.requireProfile(userId);
    const plan = await this.assignablePlan(userId, planId);
    await this.prisma.advertiserProfile.update({ where: { id: profile.id }, data: { planId: plan.id, planSelectedAt: new Date() } });
    this.security.record('advertiser_plan_assigned', { userId, actorId: adminId, detail: `plan=${plan.id}` });
  }

  async adminList(query: AdminAdvertisersQueryDto): Promise<Paginated<AdminAdvertiserDto>> {
    const where: Prisma.AdvertiserProfileWhereInput = {
      ...advertisersWhere(query),
      ...(query.status?.length ? { verificationStatus: { in: query.status } } : {}),
    };
    const { items, total } = query.sortBy === 'name' ? await this.pageByName(where, query) : await this.pageBy(where, query);
    const countsOf = await countPropertiesByOwner(this.prisma, items.map((item) => item.userId));
    return paginate(items.map((item) => this.toAdmin(item, countsOf(item.userId))), total, query.page, query.pageSize);
  }

  private async pageBy(where: Prisma.AdvertiserProfileWhereInput, query: AdminAdvertisersQueryDto): Promise<{ items: AdminProfile[]; total: number }> {
    const sort = query.sortOrder;
    const orderBy: Record<Exclude<AdminAdvertiserSortField, 'name'>, Prisma.AdvertiserProfileOrderByWithRelationInput> = {
      submittedAt: { submittedAt: { sort, nulls: 'last' } },
      updatedAt: { updatedAt: sort },
      createdAt: { createdAt: sort },
      propertiesCount: { user: { properties: { _count: sort } } },
    };
    const [items, total] = await Promise.all([
      this.prisma.advertiserProfile.findMany({
        where,
        orderBy: [orderBy[query.sortBy as keyof typeof orderBy], { userId: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: adminInclude,
      }),
      this.prisma.advertiserProfile.count({ where }),
    ]);
    return { items, total };
  }

  /**
   * Orden por el nombre que muestra el panel (empresa, nombre legal, nombre de la cuenta o correo). Prisma no
   * ordena por una expresión: filtra él y la base ordena los ids con SQL parametrizado.
   */
  private async pageByName(where: Prisma.AdvertiserProfileWhereInput, query: AdminAdvertisersQueryDto): Promise<{ items: AdminProfile[]; total: number }> {
    const ids = (await this.prisma.advertiserProfile.findMany({ where, select: { userId: true } })).map((row) => row.userId);
    const direction = query.sortOrder === 'desc' ? Prisma.sql`DESC` : Prisma.sql`ASC`;
    const page = await this.prisma.$queryRaw<{ userId: string }[]>`
      SELECT a."userId" FROM "AdvertiserProfile" a JOIN "User" u ON u."id" = a."userId"
      WHERE a."userId" = ANY(${ids}::text[])
      ORDER BY LOWER(COALESCE(NULLIF(TRIM(a."companyName"), ''), NULLIF(TRIM(a."legalName"), ''), NULLIF(TRIM(u."name"), ''), u."email")) ${direction}, a."userId" ASC
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;
    const rows = await this.prisma.advertiserProfile.findMany({ where: { userId: { in: page.map((row) => row.userId) } }, include: adminInclude });
    const byId = new Map(rows.map((row) => [row.userId, row]));
    return { items: page.flatMap(({ userId }) => byId.get(userId) ?? []), total: ids.length };
  }

  async adminStats(filter: AdminAdvertisersFilterDto): Promise<AdminAdvertiserStatsDto> {
    const where = advertisersWhere(filter);
    const [total, statuses, kinds, withoutPlan] = await Promise.all([
      this.prisma.advertiserProfile.count({ where }),
      this.prisma.advertiserProfile.groupBy({ by: ['verificationStatus'], where, _count: { _all: true } }),
      this.prisma.advertiserProfile.groupBy({ by: ['kind'], where, _count: { _all: true } }),
      this.prisma.advertiserProfile.count({ where: { AND: [where, { planId: null }] } }),
    ]);
    const byStatus = Object.fromEntries(Object.values(VerificationStatus).map((status) => [status, 0])) as Record<VerificationStatus, number>;
    for (const row of statuses) byStatus[row.verificationStatus] = row._count._all;
    const byKind = Object.fromEntries(Object.values(AdvertiserKind).map((kind) => [kind, 0])) as Record<AdvertiserKind, number>;
    let withoutKind = 0;
    for (const row of kinds) {
      if (row.kind) byKind[row.kind] = row._count._all;
      else withoutKind = row._count._all;
    }
    return { total, byStatus, byKind, withoutKind, withoutPlan };
  }

  async adminFindOne(userId: string): Promise<AdminAdvertiserDto> {
    const profile = await this.prisma.advertiserProfile.findUnique({ where: { userId }, include: adminInclude });
    if (!profile) throw new NotFoundException({ code: 'ADVERTISER_NOT_FOUND', message: 'Anunciante no encontrado.' });
    return this.toAdmin(profile, (await countPropertiesByOwner(this.prisma, [userId]))(userId));
  }

  async review(adminId: string, userId: string, dto: ReviewVerificationDto): Promise<AdminAdvertiserDto> {
    const profile = await this.requireProfile(userId);
    const rule = DECISION_RULES[dto.decision];
    if (!rule.from.includes(profile.verificationStatus)) {
      throw new ConflictException({
        code: 'INVALID_VERIFICATION_TRANSITION',
        message: `No se puede aplicar "${dto.decision}" a una solicitud en estado ${profile.verificationStatus}.`,
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.advertiserProfile.update({
        where: { id: profile.id },
        data: {
          verificationStatus: rule.to,
          feedback: dto.feedback ?? '',
          history: { create: { status: rule.to, note: rule.note } },
        },
      });
      // Una cuenta suspendida no puede mantener anuncios visibles.
      if (dto.decision === 'suspend') {
        const closed = await suspendPublishedByAdmin(tx, userId, adminId, dto.feedback || null, dto.feedback || null);
        for (const id of closed) await this.outbox.enqueue(tx, DomainEvents.PropertyCheckClosed, new PropertyCheckClosedEvent(id));
      }
      await this.outbox.enqueue(tx, DomainEvents.VerificationReviewed, new VerificationReviewedEvent(userId, dto.decision, rule.to));
    });
    this.outbox.dispatch();
    this.security.record('verification_reviewed', { userId, actorId: adminId, detail: `decision=${dto.decision}` });
    return this.adminFindOne(userId);
  }

  // ───────── Utilidades ─────────

  /** Crea el perfil si no existe y convierte al usuario en anunciante. */
  private async ensureProfile(userId: string): Promise<{ profile: ProfileWithRelations; roleChanged: boolean }> {
    const existing = await this.prisma.advertiserProfile.findUnique({ where: { userId }, include: profileInclude });
    if (existing) return { profile: existing, roleChanged: false };

    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const [profile] = await this.prisma.$transaction([
      this.prisma.advertiserProfile.create({
        data: { userId, legalName: user.name, representativeName: user.name, contactEmail: user.email },
        include: profileInclude,
      }),
      this.prisma.user.update({ where: { id: userId }, data: { role: user.role === Role.USER ? Role.ADVERTISER : user.role } }),
    ]);
    return { profile, roleChanged: user.role === Role.USER };
  }

  private async requireProfile(userId: string): Promise<ProfileWithRelations> {
    const profile = await this.prisma.advertiserProfile.findUnique({ where: { userId }, include: profileInclude });
    if (!profile) throw new NotFoundException({ code: 'ADVERTISER_NOT_FOUND', message: 'Primero complete su perfil de anunciante.' });
    return profile;
  }

  private assertEditable(status: VerificationStatus): void {
    if (!EDITABLE_VERIFICATION_STATUSES.includes(status)) {
      throw new ConflictException({ code: 'VERIFICATION_LOCKED', message: 'La solicitud no se puede modificar en su estado actual.', status });
    }
  }

  private toState(profile: ProfileWithRelations): AdvertiserStateDto {
    const fields = Object.fromEntries(ADVERTISER_FIELDS.map((key) => [key, profile[key]])) as Record<AdvertiserField, string>;
    const documents = Object.fromEntries(
      Object.values(DocumentKind).map((kind) => [kind, profile.documents.some((document) => document.kind === kind)]),
    ) as Record<DocumentKind, boolean>;
    return {
      kind: profile.kind,
      fields,
      documents,
      documentFiles: profile.documents.map((document) => ({ kind: document.kind, file: this.files.toDto(document.file) })),
      requiredDocuments: requiredDocuments(profile.kind),
      acceptedDeclaration: profile.acceptedDeclaration,
      verification: {
        status: profile.verificationStatus,
        submittedAt: profile.submittedAt?.toISOString() ?? null,
        feedback: profile.feedback,
        history: profile.history.map((item) => ({ status: item.status, date: item.createdAt.toISOString(), note: item.note })),
      },
      plan: { id: profile.planId, selectedAt: profile.planSelectedAt?.toISOString() ?? null },
      issues: getVerificationIssues({ kind: profile.kind, fields, documents, acceptedDeclaration: profile.acceptedDeclaration }),
      editable: EDITABLE_VERIFICATION_STATUSES.includes(profile.verificationStatus),
    };
  }

  private emptyState(email: string, name: string): AdvertiserStateDto {
    const fields = Object.fromEntries(ADVERTISER_FIELDS.map((key) => [key, ''])) as Record<AdvertiserField, string>;
    Object.assign(fields, { legalName: name, representativeName: name, contactEmail: email });
    const documents = Object.fromEntries(Object.values(DocumentKind).map((kind) => [kind, false])) as Record<DocumentKind, boolean>;
    return {
      kind: null,
      fields,
      documents,
      documentFiles: [],
      requiredDocuments: [],
      acceptedDeclaration: false,
      verification: { status: VerificationStatus.not_started, submittedAt: null, feedback: '', history: [] },
      plan: { id: null, selectedAt: null },
      issues: getVerificationIssues({ kind: null, fields, documents, acceptedDeclaration: false }),
      editable: true,
    };
  }

  private toAdmin(profile: AdminProfile, counts: OwnerPropertyCounts): AdminAdvertiserDto {
    return {
      ...this.toState(profile), ...counts, userId: profile.userId, user: profile.user,
      createdAt: profile.createdAt.toISOString(), updatedAt: profile.updatedAt.toISOString(),
    };
  }
}

function advertisersWhere(filter: AdminAdvertisersFilterDto): Prisma.AdvertiserProfileWhereInput {
  const and: Prisma.AdvertiserProfileWhereInput[] = [];
  if (filter.q) {
    const text = { contains: filter.q, mode: 'insensitive' } as const;
    and.push({ OR: [{ legalName: text }, { companyName: text }, { companyUid: text }, { user: { email: text } }] });
  }
  if (filter.plan?.length) {
    const planIds = filter.plan.filter((id) => id !== WITHOUT_PLAN);
    and.push({ OR: [{ planId: { in: planIds } }, ...(planIds.length < filter.plan.length ? [{ planId: null }] : [])] });
  }
  return {
    ...(filter.kind?.length ? { kind: { in: filter.kind } } : {}),
    ...(filter.canton?.length ? { canton: { in: filter.canton } } : {}),
    ...(and.length ? { AND: and } : {}),
  };
}
