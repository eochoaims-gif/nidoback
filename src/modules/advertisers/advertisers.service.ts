import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DocumentKind, Prisma, Role, VerificationStatus } from '../../generated/prisma/client';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { DomainEvents, VerificationReviewedEvent } from '../../common/events/domain-events';
import { OutboxService } from '../outbox/outbox.service';
import { pausePublishedByAdmin } from '../properties/domain/property-history';
import { PrismaService } from '../../prisma/prisma.service';
import { AdvertiserEligibilityService } from '../properties/advertiser-eligibility.service';
import { PlansService } from '../plans/plans.service';
import { FilesService, type StoredFileDto } from '../storage/files.service';
import { UploadPolicies } from '../storage/upload-policies';
import type { AdminAdvertisersQueryDto, QuotaDto, ReviewVerificationDto, UpdateAdvertiserDto } from './dto/advertiser.dto';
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

export type AdminAdvertiserDto = AdvertiserStateDto & { userId: string; user: { email: string; name: string }; updatedAt: string };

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
    const { plan, used, remaining } = await this.eligibility.quota(userId);
    return { planId: plan?.id ?? null, planActive: plan?.active ?? false, limit: plan?.maxActiveListings ?? 0, used, remaining };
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
    const { used } = await this.eligibility.quota(userId);
    if (used > plan.maxActiveListings) {
      throw new ConflictException({ code: 'PLAN_LIMIT_EXCEEDED', message: 'Tiene más anuncios activos de los que permite este plan.', used, limit: plan.maxActiveListings });
    }
    return plan;
  }

  // ───────── Administración ─────────

  /** El administrador asigna o cambia el plan de un anunciante existente (mismas reglas, sin cobro). */
  async adminAssignPlan(userId: string, planId: string): Promise<AdminAdvertiserDto> {
    const profile = await this.requireProfile(userId);
    const plan = await this.assignablePlan(userId, planId);
    await this.prisma.advertiserProfile.update({ where: { id: profile.id }, data: { planId: plan.id, planSelectedAt: new Date() } });
    return this.adminFindOne(userId);
  }

  async adminList(query: AdminAdvertisersQueryDto): Promise<Paginated<AdminAdvertiserDto>> {
    const where: Prisma.AdvertiserProfileWhereInput = {
      ...(query.status?.length ? { verificationStatus: { in: query.status } } : {}),
      ...(query.q
        ? {
            OR: [
              { legalName: { contains: query.q, mode: 'insensitive' } },
              { companyName: { contains: query.q, mode: 'insensitive' } },
              { companyUid: { contains: query.q, mode: 'insensitive' } },
              { user: { email: { contains: query.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const include = { ...profileInclude, user: { select: { email: true, name: true } } } satisfies Prisma.AdvertiserProfileInclude;
    const [items, total] = await this.prisma.$transaction([
      this.prisma.advertiserProfile.findMany({
        where,
        orderBy: [{ submittedAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include,
      }),
      this.prisma.advertiserProfile.count({ where }),
    ]);
    return paginate(items.map((item) => this.toAdmin(item)), total, query.page, query.pageSize);
  }

  async adminFindOne(userId: string): Promise<AdminAdvertiserDto> {
    const profile = await this.prisma.advertiserProfile.findUnique({
      where: { userId },
      include: { ...profileInclude, user: { select: { email: true, name: true } } },
    });
    if (!profile) throw new NotFoundException({ code: 'ADVERTISER_NOT_FOUND', message: 'Anunciante no encontrado.' });
    return this.toAdmin(profile);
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
        await pausePublishedByAdmin(tx, userId, adminId, dto.feedback || null);
      }
      await this.outbox.enqueue(tx, DomainEvents.VerificationReviewed, new VerificationReviewedEvent(userId, dto.decision, rule.to));
    });
    this.outbox.dispatch();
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

  private toAdmin(profile: ProfileWithRelations & { user: { email: string; name: string } }): AdminAdvertiserDto {
    return { ...this.toState(profile), userId: profile.userId, user: profile.user, updatedAt: profile.updatedAt.toISOString() };
  }
}
