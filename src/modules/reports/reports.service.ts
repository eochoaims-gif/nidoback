import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { paginate, type Paginated } from '../../common/dto/pagination.dto';
import { DomainEvents, PropertyReportedEvent, PropertyReportResolvedEvent } from '../../common/events/domain-events';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { Prisma, ReportCaseStatus, type ReportReason } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { OutboxService } from '../outbox/outbox.service';
import { AdminPropertiesService } from '../properties/admin/admin-properties.service';
import { PUBLIC_PROPERTY_WHERE } from '../properties/contract-codes';
import type { CreatePropertyReportDto, ReportCaseDetailDto, ReportCaseDto, ReportCasesQueryDto, ResolveReportCaseDto } from './reports.dto';

/** Denuncias que se guardan por caso: las siguientes ya no aportan nada y podrían usarse para llenar la base. */
export const MAX_REPORTS_PER_CASE = 100;
/** Conservación de los casos resueltos. */
export const RESOLVED_CASE_RETENTION_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN_ATTEMPTS = 3;

const caseInclude = {
  property: { select: { id: true, slug: true, title: true, city: true, status: true } },
  owner: { select: { id: true, name: true, email: true } },
  resolvedBy: { select: { id: true, name: true } },
} satisfies Prisma.PropertyReportCaseInclude;
type CaseRow = Prisma.PropertyReportCaseGetPayload<{ include: typeof caseInclude }>;
type LockedCase = { id: string; reportCount: number };

/** Denuncias de anuncios publicados. Se agrupan en un caso por anuncio, que administración resuelve de una vez. */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly properties: AdminPropertiesService,
  ) {}

  /** Repetir la denuncia con la misma cuenta no hace nada: la respuesta es la misma. */
  async create(slug: string, dto: CreatePropertyReportDto, user?: AuthenticatedUser): Promise<void> {
    const property = await this.prisma.property.findFirst({
      where: { OR: [{ slug }, { id: slug }], ...PUBLIC_PROPERTY_WHERE },
      select: { id: true, ownerId: true, title: true },
    });
    if (!property) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
    if (user?.id === property.ownerId) throw new ForbiddenException({ code: 'OWN_PROPERTY', message: 'No puede denunciar su propio anuncio.' });

    for (let attempt = 0; attempt < OPEN_ATTEMPTS; attempt += 1) {
      const done = await this.prisma.$transaction(async (tx) => {
        const { count: opened } = await tx.propertyReportCase.createMany({
          data: { openKey: property.id, propertyId: property.id, ownerId: property.ownerId, propertyTitle: property.title },
          skipDuplicates: true,
        });
        // Bloquea el caso: ninguna denuncia se añade mientras un administrador lo resuelve.
        const [current] = await tx.$queryRaw<LockedCase[]>`SELECT "id", "reportCount" FROM "PropertyReportCase" WHERE "openKey" = ${property.id} FOR UPDATE`;
        if (!current) return false; // Se resolvió justo ahora: se abre otro.
        if (current.reportCount >= MAX_REPORTS_PER_CASE) return true;
        const { count } = await tx.propertyReport.createMany({
          data: { caseId: current.id, reporterId: user?.id ?? null, reason: dto.reason, details: dto.details ?? '' },
          skipDuplicates: true,
        });
        if (count) await tx.propertyReportCase.update({ where: { id: current.id }, data: { reportCount: { increment: 1 }, lastReportAt: new Date() } });
        if (opened) await this.outbox.enqueue(tx, DomainEvents.PropertyReported, new PropertyReportedEvent(property.id, property.title));
        return true;
      });
      if (done) return this.outbox.dispatch();
    }
    throw new ConflictException({ code: 'REPORT_CASE_BUSY', message: 'Inténtelo de nuevo.' });
  }

  async stats(): Promise<{ open: number; resolved: number }> {
    const [open, total] = await this.prisma.$transaction([
      this.prisma.propertyReportCase.count({ where: { status: ReportCaseStatus.open } }),
      this.prisma.propertyReportCase.count(),
    ]);
    return { open, resolved: total - open };
  }

  async list(query: ReportCasesQueryDto): Promise<Paginated<ReportCaseDto>> {
    const contains = query.q ? { contains: query.q, mode: 'insensitive' as const } : undefined;
    const where: Prisma.PropertyReportCaseWhereInput = {
      ...(query.status === 'all' ? {} : { status: query.status === 'open' ? ReportCaseStatus.open : { not: ReportCaseStatus.open } }),
      ...(query.reason ? { reports: { some: { reason: query.reason } } } : {}),
      ...(contains ? { OR: [{ propertyTitle: contains }, { property: { OR: [{ title: contains }, { city: contains }] } }, { owner: { OR: [{ name: contains }, { email: contains }] } }] } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.propertyReportCase.findMany({
        where,
        include: caseInclude,
        orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.propertyReportCase.count({ where }),
    ]);
    const reasons = await this.reasonsOf(rows.map((row) => row.id));
    return paginate(rows.map((row) => toCaseDto(row, reasons.get(row.id))), total, query.page, query.pageSize);
  }

  async findOne(id: string): Promise<ReportCaseDetailDto> {
    const row = await this.prisma.propertyReportCase.findUnique({
      where: { id },
      include: {
        ...caseInclude,
        reports: { include: { reporter: { select: { id: true, name: true, email: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] },
      },
    });
    if (!row) throw notFound();
    const [reasons, ownerUpheldCases] = await Promise.all([
      this.reasonsOf([id]),
      row.ownerId ? this.prisma.propertyReportCase.count({ where: { ownerId: row.ownerId, status: ReportCaseStatus.upheld, id: { not: id } } }) : 0,
    ]);
    return {
      ...toCaseDto(row, reasons.get(id)),
      ownerUpheldCases,
      reports: row.reports.map(({ id: reportId, reason, details, createdAt, reporter }) => ({ id: reportId, reason, details, createdAt: createdAt.toISOString(), reporter })),
    };
  }

  /** Resolución, suspensión del anuncio y avisos se confirman juntos. */
  async resolve(adminId: string, id: string, dto: ResolveReportCaseDto): Promise<ReportCaseDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PropertyReportCase" WHERE "id" = ${id} FOR UPDATE`;
      const current = await tx.propertyReportCase.findUnique({
        where: { id },
        include: { reports: { where: { reporterId: { not: null } }, select: { reporterId: true } } },
      });
      if (!current) throw notFound();
      if (current.status !== ReportCaseStatus.open) throw new ConflictException({ code: 'REPORT_CASE_RESOLVED', message: 'Otro administrador ya resolvió este caso.' });
      if (dto.expectedReportCount !== undefined && dto.expectedReportCount !== current.reportCount) {
        throw new ConflictException({ code: 'STALE_REPORT_CASE', message: 'Llegaron más denuncias. Vuelva a cargar el caso.' });
      }
      if (dto.decision === 'suspend') {
        if (!current.propertyId) throw new ConflictException({ code: 'PROPERTY_DELETED', message: 'El anunciante eliminó el anuncio.' });
        await this.properties.suspendIn(tx, adminId, current.propertyId, dto.note!);
      }
      const upheld = dto.decision !== 'dismiss';
      await tx.propertyReportCase.update({
        where: { id },
        data: {
          status: upheld ? ReportCaseStatus.upheld : ReportCaseStatus.dismissed,
          openKey: null,
          resolvedAt: new Date(),
          resolvedById: adminId,
          resolutionNote: dto.internalNote || null,
        },
      });
      await this.outbox.enqueue(tx, DomainEvents.PropertyReportResolved, new PropertyReportResolvedEvent(
        current.openKey!, current.propertyTitle, upheld, current.reports.map((report) => report.reporterId!),
      ));
    });
    this.outbox.dispatch();
    return this.findOne(id);
  }

  @Cron(CronExpression.EVERY_DAY_AT_5AM, { name: 'report-cases-retention', timeZone: 'Europe/Zurich' })
  async purgeResolved(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - RESOLVED_CASE_RETENTION_DAYS * DAY_MS);
    return (await this.prisma.propertyReportCase.deleteMany({ where: { resolvedAt: { lt: cutoff } } })).count;
  }

  private async reasonsOf(caseIds: string[]): Promise<Map<string, ReportCaseDto['reasons']>> {
    const reasons = new Map<string, ReportCaseDto['reasons']>();
    if (!caseIds.length) return reasons;
    const groups = await this.prisma.propertyReport.groupBy({ by: ['caseId', 'reason'], where: { caseId: { in: caseIds } }, _count: { _all: true } });
    for (const { caseId, reason, _count } of groups) reasons.set(caseId, { ...reasons.get(caseId), [reason satisfies ReportReason]: _count._all });
    return reasons;
  }
}

function toCaseDto(row: CaseRow, reasons: ReportCaseDto['reasons'] = {}): ReportCaseDto {
  return {
    id: row.id,
    status: row.status,
    propertyTitle: row.propertyTitle,
    property: row.property,
    owner: row.owner,
    reportCount: row.reportCount,
    reasons,
    openedAt: row.openedAt.toISOString(),
    lastReportAt: row.lastReportAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolvedBy: row.resolvedBy,
    resolutionNote: row.resolutionNote,
  };
}

const notFound = () => new NotFoundException({ code: 'REPORT_CASE_NOT_FOUND', message: 'Caso no encontrado.' });
