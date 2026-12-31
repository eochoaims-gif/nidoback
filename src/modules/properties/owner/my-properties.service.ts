import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  DomainEvents, PropertyCheckClosedEvent, PropertySensitiveEditEvent, PropertySubmittedEvent, PropertyWithdrawnEvent,
} from '../../../common/events/domain-events';
import { OutboxService } from '../../outbox/outbox.service';
import { MediaKind, Prisma, PropertyStatus, type PropertyType, type StoredFile } from '../../../generated/prisma/client';
import { paginate, type Paginated } from '../../../common/dto/pagination.dto';
import { createSlug } from '../../../common/utils/slug';
import { PrismaService } from '../../../prisma/prisma.service';
import { FilesService, type DirectUploadDto, type DirectUploadRequest } from '../../storage/files.service';
import { propertyFolder, propertyMediaPolicy } from '../../storage/upload-policies';
import { AdvertiserEligibilityService, type ListingQuota } from '../advertiser-eligibility.service';
import { diffLiveEdit, LIVE_STATUSES, type PropertyFieldChange, type ReviewField } from '../domain/live-edit.policy';
import { ownerHistoryAction, recordPropertyHistory } from '../domain/property-history';
import { recordModeration } from '../domain/property-moderation';
import { PropertyStatusMachine } from '../domain/property-status.machine';
import { clearNotApplicable, notApplicableFields } from '../domain/property-type.rules';
import { getSubmissionIssues } from '../domain/submission.policy';
import type { AdvertiserPropertyDto, PropertyMediaDto } from '../property.dto';
import { markSensitiveEdit, publicContactChanged, toPendingCheck } from '../domain/sensitive-changes';
import { recordSuspendedEdit, recordSuspendedMediaEdit } from '../domain/suspended-edit';
import { mediaLimit } from '../domain/media-limits';
import { propertyInclude, PropertyMapper, type PropertyWithRelations } from '../property.mapper';
import { toCreateData, toFullProperty, updatePropertyIf, type PropertyData } from '../property-record';
import type { MyPropertiesQueryDto } from './dto/property-input.dto';
import type { VideoTextDto } from './dto/video-text.dto';
import { toPropertyData, type AdvertiserPropertyInputDto, type ReorderMediaContractDto } from './dto/advertiser-property-input.dto';


export interface OwnerSummaryDto {
  total: number;
  byStatus: Record<PropertyStatus, number>;
  favorites: number;
  quota: ListingQuota;
}

/** Gestión de anuncios propios del anunciante (dashboard y asistente de publicación). */
@Injectable()
export class MyPropertiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mapper: PropertyMapper,
    private readonly files: FilesService,
    private readonly eligibility: AdvertiserEligibilityService,
    private readonly outbox: OutboxService,
  ) {}

  async list(ownerId: string, query: MyPropertiesQueryDto): Promise<Paginated<AdvertiserPropertyDto>> {
    const where: Prisma.PropertyWhereInput = {
      ownerId,
      ...(query.status?.length ? { status: { in: query.status } } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { city: { contains: query.q, mode: 'insensitive' } },
              { address: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const orderBy: Prisma.PropertyOrderByWithRelationInput[] = {
      updated: [{ updatedAt: 'desc' as const }],
      created: [{ createdAt: 'desc' as const }],
      title: [{ title: 'asc' as const }],
      price: [{ salePrice: { sort: 'desc' as const, nulls: 'last' as const } }, { rentPrice: { sort: 'desc' as const, nulls: 'last' as const } }],
    }[query.sort];
    const [items, total] = await Promise.all([
      this.prisma.property.findMany({
        where,
        orderBy: [...orderBy, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: propertyInclude,
      }),
      this.prisma.property.count({ where }),
    ]);
    return paginate(items.map((item) => this.mapper.toAdvertiser(item)), total, query.page, query.pageSize);
  }

  /** KPIs del dashboard: totales por estado, favoritos recibidos y cupo del plan. */
  async summary(ownerId: string): Promise<OwnerSummaryDto> {
    const [groups, favorites, quota] = await Promise.all([
      this.prisma.property.groupBy({ by: ['status'], where: { ownerId }, _count: { _all: true } }),
      this.prisma.favorite.count({ where: { property: { ownerId } } }),
      this.eligibility.quota(ownerId),
    ]);
    const byStatus = Object.fromEntries(Object.values(PropertyStatus).map((status) => [status, 0])) as Record<PropertyStatus, number>;
    for (const group of groups) byStatus[group.status] = group._count._all;
    return { total: groups.reduce((sum, group) => sum + group._count._all, 0), byStatus, favorites, quota };
  }

  async findOne(ownerId: string, id: string): Promise<AdvertiserPropertyDto> {
    return this.mapper.toAdvertiser(await this.load(ownerId, id));
  }

  async create(ownerId: string, dto: AdvertiserPropertyInputDto): Promise<AdvertiserPropertyDto> {
    const owner = await this.prisma.user.findUniqueOrThrow({ where: { id: ownerId }, select: { name: true, email: true } });
    const fields = withTypeRules(dto, null);
    const property = await this.prisma.property.create({
      data: {
        ...toCreateData({
          ...fields,
          title: dto.title ?? '',
          // Igual que `createInitialPropertyFormValues`: el contacto parte de los datos de registro.
          contactName: dto.contact?.name || owner.name,
          contactEmail: dto.contact?.email || owner.email,
          slug: createSlug(dto.title || 'propiedad'),
          status: PropertyStatus.draft,
        }),
        owner: { connect: { id: ownerId } },
      },
      include: propertyInclude,
    });
    return this.mapper.toAdvertiser(property);
  }

  async update(ownerId: string, id: string, dto: AdvertiserPropertyInputDto): Promise<AdvertiserPropertyDto> {
    const property = await this.load(ownerId, id);
    if (LIVE_STATUSES.includes(property.status)) return this.updateLive(ownerId, property, dto);
    this.assertEditable(property);
    const data = withTypeRules(dto, property.propertyType);
    const { changes, reviewFields } = diffLiveEdit(toFullProperty(property), data);
    if (property.status !== PropertyStatus.suspended) {
      const changed = changes.length > 0 || reviewFields.length > 0;
      return this.prisma.$transaction((tx) => this.saveIfUnchanged(tx, property, { ...data, ...(changed ? editedAfterRejection(property) : {}) }));
    }

    return this.prisma.$transaction(async (tx) => {
      const saved = await this.saveIfUnchanged(tx, property, data);
      const edited: PropertyFieldChange[] = [...changes, ...reviewFields.map((field) => ({ field }))];
      if (edited.length) await recordSuspendedEdit(tx, property.id, ownerId, edited);
      return saved;
    });
  }

  /** Anuncio publicado o pausado: guarda al instante lo que no necesita revisión y lo deja en el historial. */
  private async updateLive(ownerId: string, property: PropertyWithRelations, dto: AdvertiserPropertyInputDto): Promise<AdvertiserPropertyDto> {
    const current = toFullProperty(property);
    const { data, reviewFields, changes } = diffLiveEdit(current, withTypeRules(dto, property.propertyType));
    if (reviewFields.length) throw reviewRequired(property.status, reviewFields);
    if (!changes.length) return this.mapper.toAdvertiser(property);

    // No puede quedar visible con datos obligatorios vacíos; lo que ya faltaba no impide otros cambios.
    const images = property.media.filter((media) => media.kind === MediaKind.image).length;
    const previous = getSubmissionIssues(current, images);
    const issues = getSubmissionIssues({ ...current, ...data }, images).filter((issue) => !previous.includes(issue));
    if (issues.length) throw new UnprocessableEntityException({ code: 'PROPERTY_INCOMPLETE', message: 'Faltan datos obligatorios.', issues });

    const sensitive = {
      contact: publicContactChanged(current, { ...current, ...data }, property.owner.phone),
      price: 'salePrice' in data || 'rentPrice' in data,
    };
    const { saved, notify } = await this.prisma.$transaction(async (tx) => {
      const result = await this.saveIfUnchanged(tx, property, data);
      await recordPropertyHistory(tx, {
        propertyId: property.id, actorId: ownerId, action: 'edited', fromStatus: property.status, toStatus: property.status, changes,
      });
      const isNew = await markSensitiveEdit(tx, property.id, sensitive);
      if (isNew) await this.outbox.enqueue(tx, DomainEvents.PropertySensitiveEdit, new PropertySensitiveEditEvent(property.id, result.title));
      return { saved: result, notify: isNew };
    });
    if (notify) this.outbox.dispatch();
    return saved;
  }

  /** La condición evita guardar en un anuncio que acaba de publicarse, enviarse a revisión o suspenderse. */
  private async saveIfUnchanged(tx: Prisma.TransactionClient, property: PropertyWithRelations, data: PropertyData): Promise<AdvertiserPropertyDto> {
    const saved = await updatePropertyIf(tx, property.id, { status: property.status }, data);
    if (!saved) throw new ConflictException({ code: 'STALE_PROPERTY', message: 'El estado del anuncio acaba de cambiar. Vuelva a cargarlo.' });
    return this.mapper.toAdvertiser(await tx.property.findUniqueOrThrow({ where: { id: property.id }, include: propertyInclude }));
  }

  async remove(ownerId: string, id: string): Promise<void> {
    const property = await this.load(ownerId, id);
    const files = property.media.flatMap((media) => (media.file ? [media.file] : []));
    await this.prisma.$transaction([
      this.prisma.property.delete({ where: { id } }),
      this.prisma.storedFile.deleteMany({ where: { id: { in: files.map((file) => file.id) } } }),
    ]);
    await this.files.purgeStorage(files, [propertyFolder(id)]);
  }

  /** Copia el anuncio (datos y archivos) como un nuevo borrador. */
  async duplicate(ownerId: string, id: string): Promise<AdvertiserPropertyDto> {
    const source = await this.load(ownerId, id);
    // El id se decide antes de copiar: los archivos van a la carpeta del anuncio nuevo.
    const copyId = randomUUID();
    const copiedFiles: StoredFile[] = [];
    try {
      const media: Prisma.PropertyMediaCreateWithoutPropertyInput[] = [];
      for (const item of source.media) {
        if (item.file) {
          const file = await this.files.duplicate(item.file, ownerId, propertyMediaPolicy(item.kind, copyId).folder);
          copiedFiles.push(file);
          media.push({ kind: item.kind, position: item.position, title: item.title, description: item.description, file: { connect: { id: file.id } } });
        } else {
          media.push({ kind: item.kind, position: item.position, title: item.title, description: item.description, externalUrl: item.externalUrl });
        }
      }
      const {
        id: _id, slug: _slug, status: _status, ownerId: _ownerId, createdAt: _c, updatedAt: _u, publishedAt: _p, expiresAt: _e,
        moderationNote: _m, featured: _f, featuredUntil: _fu, badge: _b, approvedSalePrice: _as, approvedRentPrice: _ar,
        pendingCheckSince: _pc, pendingCheckReasons: _pr, editedSinceSuspension: _es, editedSinceRejection: _er, media: _media, owner: _owner, virtualTour: _tour, ...fields
      } = toFullProperty(source);
      const copy = await this.prisma.property.create({
        data: { ...toCreateData({ ...fields, slug: createSlug(source.title), status: PropertyStatus.draft }), id: copyId, owner: { connect: { id: ownerId } }, media: { create: media } },
        include: propertyInclude,
      });
      return this.mapper.toAdvertiser(copy);
    } catch (error) {
      await Promise.all(copiedFiles.map((file) => this.files.remove(file).catch(() => undefined)));
      throw error;
    }
  }

  async changeStatus(ownerId: string, id: string, status: PropertyStatus): Promise<AdvertiserPropertyDto> {
    const property = await this.load(ownerId, id);
    if (!PropertyStatusMachine.canTransition(property.status, status, 'owner', property.operation)) {
      throw new ConflictException({
        code: 'INVALID_STATUS_TRANSITION',
        message: `No se puede pasar de ${property.status} a ${status}.`,
        allowed: PropertyStatusMachine.availableTransitions(property.status, 'owner', property.operation),
      });
    }

    if (status === PropertyStatus.in_review) {
      if (property.editedSinceRejection === false) {
        throw new ConflictException({ code: 'UNCHANGED_SINCE_REJECTION', message: 'Cambie algo del anuncio antes de volver a enviarlo.' });
      }
      const images = property.media.filter((media) => media.kind === MediaKind.image).length;
      const issues = getSubmissionIssues(toFullProperty(property), images);
      if (issues.length) {
        throw new UnprocessableEntityException({ code: 'PROPERTY_INCOMPLETE', message: 'Faltan datos obligatorios.', issues });
      }
      await this.eligibility.assertCanSubmit(ownerId);
    }
    if (status === PropertyStatus.published && property.expiresAt && property.expiresAt <= new Date()) {
      throw new ConflictException({ code: 'PROPERTY_EXPIRED', message: 'El anuncio ha vencido.' });
    }
    // Con la cuenta suspendida tampoco puede volver a publicar lo que él mismo había pausado.
    if (status === PropertyStatus.published) await this.eligibility.assertNotSuspended(ownerId);

    const updated = await this.prisma.$transaction(async (tx) => {
      // La condición evita pisar una suspensión de administración hecha al mismo tiempo.
      const { count } = await tx.property.updateMany({ where: { id, status: property.status }, data: { status, ...(status === PropertyStatus.in_review ? { editedSinceRejection: null } : {}) } });
      if (!count) throw new ConflictException({ code: 'INVALID_STATUS_TRANSITION', message: 'El estado del anuncio acaba de cambiar. Vuelva a cargarlo.' });
      // Un envío nuevo deja sin efecto la observación anterior.
      if (status === PropertyStatus.in_review) await recordModeration(tx, { propertyId: id, status, note: null, reviewerId: null });
      const result = await tx.property.findUniqueOrThrow({ where: { id }, include: propertyInclude });
      await recordPropertyHistory(tx, {
        propertyId: id, actorId: ownerId, action: ownerHistoryAction(property.status, status), fromStatus: property.status, toStatus: status,
      });
      if (status === PropertyStatus.in_review) {
        await this.outbox.enqueue(tx, DomainEvents.PropertySubmitted, new PropertySubmittedEvent(result.id, ownerId, result.title));
      } else if (property.status === PropertyStatus.in_review) {
        // Retirado de la revisión por el anunciante: el aviso a administración deja de requerir acción.
        await this.outbox.enqueue(tx, DomainEvents.PropertyWithdrawn, new PropertyWithdrawnEvent(result.id, ownerId));
      }
      // Deja de verse: no hay nada que comprobar, y volver a publicarlo exige revisión.
      if (toPendingCheck(property) && !toPendingCheck(result)) {
        await this.outbox.enqueue(tx, DomainEvents.PropertyCheckClosed, new PropertyCheckClosedEvent(id));
      }
      return result;
    });
    this.outbox.dispatch();
    return this.mapper.toAdvertiser(updated);
  }

  // ───────── Medios ─────────

  async addMedia(ownerId: string, id: string, kind: MediaKind, upload: Express.Multer.File | undefined, text: VideoTextDto): Promise<PropertyMediaDto> {
    assertTextAllowed(kind, text);
    const property = await this.assertCanAddMedia(ownerId, id, kind);
    const file = await this.files.store(ownerId, upload, propertyMediaPolicy(kind, id));
    return this.attachMedia(ownerId, property, kind, file, text);
  }

  /**
   * Vídeos grandes: el navegador los sube directamente al proveedor (Cloudinary) con una firma de un solo
   * uso, sin pasar por la memoria de la API. Mismas reglas que la subida normal (estado editable, máximo
   * por anuncio, tipos y tamaño), que se comprueban al pedir la firma y otra vez al confirmar.
   */
  async startDirectUpload(ownerId: string, id: string, declared: DirectUploadRequest): Promise<DirectUploadDto> {
    await this.assertCanAddMedia(ownerId, id, MediaKind.video);
    return this.files.createDirectUpload(ownerId, propertyMediaPolicy(MediaKind.video, id), declared, directUploadContext(id));
  }

  async completeDirectUpload(ownerId: string, id: string, uploadToken: string, text: VideoTextDto): Promise<PropertyMediaDto> {
    const property = await this.assertCanAddMedia(ownerId, id, MediaKind.video);
    const file = await this.files.completeDirectUpload(ownerId, propertyMediaPolicy(MediaKind.video, id), uploadToken, directUploadContext(id));
    return this.attachMedia(ownerId, property, MediaKind.video, file, text);
  }

  /** Título y descripción de un vídeo. Mismas reglas que los archivos: en un anuncio publicado exige revisión. */
  async updateVideoText(ownerId: string, id: string, mediaId: string, { title, description }: VideoTextDto): Promise<PropertyMediaDto> {
    const property = await this.load(ownerId, id);
    this.assertEditable(property);
    const media = property.media.find((item) => item.id === mediaId);
    if (!media) throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Archivo no encontrado.' });
    assertTextAllowed(media.kind, { title, description });
    const unchanged = (title === undefined || title === media.title) && (description === undefined || description === media.description);
    if (unchanged) return this.mapper.toAdvertiser(property).media.find((item) => item.id === mediaId)!;
    const saved = await this.prisma.$transaction(async (tx) => {
      // Primero la fila del anuncio: si acaba de enviarse a revisión, no se cambia nada.
      const updated = await this.touchMedia(tx, ownerId, property);
      const { count } = await tx.propertyMedia.updateMany({ where: { id: mediaId, propertyId: id }, data: { title, description } });
      return count ? updated.media.find((item) => item.id === mediaId) : undefined;
    });
    if (!saved) throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Archivo no encontrado.' });
    return { ...saved, title: title === undefined ? saved.title : title, description: description === undefined ? saved.description : description };
  }

  /**
   * Antes de cambiar archivos, dentro de la transacción: bloquea la fila, comprueba que el anuncio sigue en el mismo
   * estado (una subida lenta no puede entrar en un anuncio que ya está en revisión) y, si está suspendido o viene de un
   * rechazo, deja constancia del cambio.
   */
  private async touchMedia(tx: Prisma.TransactionClient, ownerId: string, property: PropertyWithRelations): Promise<AdvertiserPropertyDto> {
    const saved = await this.saveIfUnchanged(tx, property, editedAfterRejection(property));
    if (property.status === PropertyStatus.suspended) await recordSuspendedMediaEdit(tx, property.id, ownerId);
    return saved;
  }

  private async assertCanAddMedia(ownerId: string, id: string, kind: MediaKind): Promise<PropertyWithRelations> {
    const property = await this.load(ownerId, id);
    this.assertEditable(property);
    const count = property.media.filter((media) => media.kind === kind).length;
    const limit = mediaLimit(kind, property.owner.advertiser?.plan);
    if (count >= limit) {
      throw new UnprocessableEntityException({ code: 'MEDIA_LIMIT_REACHED', message: `Máximo ${limit} archivos de tipo ${kind}.`, kind, limit });
    }
    return property;
  }

  private async attachMedia(ownerId: string, property: PropertyWithRelations, kind: MediaKind, file: StoredFile, { title, description }: VideoTextDto): Promise<PropertyMediaDto> {
    const position = property.media.filter((media) => media.kind === kind).length;
    try {
      const media = await this.prisma.$transaction(async (tx) => {
        await this.touchMedia(tx, ownerId, property);
        return tx.propertyMedia.create({ data: { propertyId: property.id, kind, position, fileId: file.id, title, description } });
      });
      const saved = this.mapper.toAdvertiser(await this.load(ownerId, property.id)).media.find((item) => item.id === media.id);
      if (!saved) throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Archivo no encontrado.' });
      return saved;
    } catch (error) {
      await this.files.remove(file);
      throw error;
    }
  }

  async removeMedia(ownerId: string, id: string, mediaId: string): Promise<void> {
    const property = await this.load(ownerId, id);
    this.assertEditable(property);
    const media = property.media.find((item) => item.id === mediaId);
    if (!media) throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Archivo no encontrado.' });
    const { file } = media;
    await this.prisma.$transaction(async (tx) => {
      await this.touchMedia(tx, ownerId, property);
      // El registro del archivo arrastra el del anuncio (en cascada). Si otra petición ya lo quitó, no hay nada que hacer.
      if (file) await tx.storedFile.deleteMany({ where: { id: file.id } });
      else await tx.propertyMedia.deleteMany({ where: { id: mediaId } });
      await this.reindex(tx, id, media.kind);
    });
    if (file) await this.files.purgeStorage([file], []);
  }

  async reorderMedia(ownerId: string, id: string, dto: ReorderMediaContractDto): Promise<PropertyMediaDto[]> {
    const property = await this.load(ownerId, id);
    this.assertEditable(property);
    const current = property.media.filter((media) => media.kind === dto.kind).map((media) => media.id);
    if (current.length !== dto.mediaIds.length || !current.every((mediaId) => dto.mediaIds.includes(mediaId))) {
      throw new UnprocessableEntityException({ code: 'INVALID_MEDIA_ORDER', message: 'La lista debe contener todos los archivos de ese tipo.' });
    }
    // El mismo orden no es un cambio.
    if (!current.every((mediaId, position) => mediaId === dto.mediaIds[position])) {
      await this.prisma.$transaction(async (tx) => {
        await this.touchMedia(tx, ownerId, property);
        await setPositions(tx, dto.mediaIds);
      });
    }
    return (await this.findOne(ownerId, id)).media.filter((media) => media.kind === dto.kind);
  }

  async openMedia(ownerId: string, id: string, mediaId: string) {
    const property = await this.load(ownerId, id);
    const media = property.media.find((item) => item.id === mediaId);
    if (!media?.file) throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Archivo no encontrado.' });
    return { file: media.file, stream: await this.files.open(media.file) };
  }

  /** Comprueba la propiedad del recurso (evita IDOR): un anuncio ajeno responde 404. */
  async assertOwner(ownerId: string, id: string): Promise<PropertyWithRelations> {
    return this.load(ownerId, id);
  }

  private async load(ownerId: string, id: string): Promise<PropertyWithRelations> {
    const property = await this.prisma.property.findFirst({ where: { id, ownerId }, include: propertyInclude });
    if (!property) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
    return property;
  }

  /** Contenido completo y archivos: en un anuncio publicado o pausado exige retirarlo antes. */
  private assertEditable(property: PropertyWithRelations): void {
    if (LIVE_STATUSES.includes(property.status)) throw reviewRequired(property.status, ['media']);
    if (!PropertyStatusMachine.isEditable(property.status)) {
      throw new ConflictException({
        code: 'PROPERTY_NOT_EDITABLE',
        message: 'Este anuncio no se puede editar en su estado actual.',
        status: property.status,
      });
    }
  }

  private async reindex(tx: Prisma.TransactionClient, propertyId: string, kind: MediaKind): Promise<void> {
    const items = await tx.propertyMedia.findMany({ where: { propertyId, kind }, orderBy: { position: 'asc' }, select: { id: true } });
    await setPositions(tx, items.map((item) => item.id));
  }
}

/** Tras un rechazo, el primer cambio real permite volver a enviar el anuncio. */
const editedAfterRejection = (property: Pick<PropertyWithRelations, 'editedSinceRejection'>): { editedSinceRejection?: true } =>
  (property.editedSinceRejection === false ? { editedSinceRejection: true } : {});

/** Una sola consulta: con decenas de fotos, una por foto alargaría la transacción que bloquea el anuncio. */
async function setPositions(tx: Prisma.TransactionClient, mediaIds: string[]): Promise<void> {
  if (!mediaIds.length) return;
  await tx.$executeRaw`
    UPDATE "PropertyMedia" AS m SET "position" = o."ord" - 1
    FROM unnest(${mediaIds}::text[]) WITH ORDINALITY AS o("id", "ord")
    WHERE m."id" = o."id"`;
}

/** Datos recibidos según el tipo de inmueble (el que llega o, si no llega, el guardado): 422 si alguno no aplica. */
function withTypeRules(dto: AdvertiserPropertyInputDto, storedType: PropertyType | null): PropertyData {
  const data = toPropertyData(dto);
  const type = data.propertyType === undefined ? storedType : data.propertyType;
  const fields = notApplicableFields(type, data);
  if (fields.length) {
    throw new UnprocessableEntityException({ code: 'FIELD_NOT_APPLICABLE', message: 'Este tipo de inmueble no admite esos datos.', fields });
  }
  return { ...data, ...(clearNotApplicable(type) as PropertyData) };
}

/** El cliente avisa, pasa el anuncio a `draft`, guarda y lo envía a revisión. */
function reviewRequired(status: PropertyStatus, fields: ReviewField[]): ConflictException {
  return new ConflictException({
    code: 'REVIEW_REQUIRED',
    message: 'Estos cambios necesitan revisión: el anuncio debe volver a borrador y dejará de verse hasta que se apruebe.',
    fields,
    status,
  });
}

/** Las fotos y los documentos no llevan texto. */
function assertTextAllowed(kind: MediaKind, { title, description }: VideoTextDto): void {
  if (kind === MediaKind.video || (!title && !description)) return;
  throw new UnprocessableEntityException({ code: 'MEDIA_TEXT_NOT_SUPPORTED', message: 'Solo los vídeos admiten título y descripción.' });
}

/** El token de subida solo sirve para los vídeos de este anuncio. */
function directUploadContext(propertyId: string): string {
  return `property:${propertyId}:video`;
}
