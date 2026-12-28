import { Injectable, NotFoundException } from '@nestjs/common';
import { Operation } from '../../../generated/prisma/client';
import { paginate, type Paginated } from '../../../common/dto/pagination.dto';
import { PrismaService } from '../../../prisma/prisma.service';
import { isPointInPolygon } from '../domain/geo';
import type { PublicPropertyDto } from '../property.dto';
import { propertyInclude, PropertyMapper } from '../property.mapper';
import { toPublicOperation, type OperationCode, PUBLIC_PROPERTY_WHERE } from '../contract-codes';
import { CatalogQueryBuilder } from './catalog-query.builder';
import type { CatalogQueryDto } from './catalog-query.dto';

/** Máximo de candidatos evaluados con punto-en-polígono (sin PostGIS). */
const POLYGON_CANDIDATE_LIMIT = 5000;
/** Máximo de marcadores devueltos al mapa del catálogo. */
export const MAP_POINTS_LIMIT = 1000;

/** Marcador ligero del mapa: el listado se pagina aparte. */
export interface CatalogMapPointDto {
  id: string;
  slug: string;
  title: string;
  operation: OperationCode;
  price: number;
  latitude: number;
  longitude: number;
}

@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mapper: PropertyMapper,
  ) {}

  async search(dto: CatalogQueryDto): Promise<Paginated<PublicPropertyDto>> {
    const { where, orderBy, polygon } = CatalogQueryBuilder.fromDto(dto);
    const skip = (dto.page - 1) * dto.pageSize;

    if (!polygon) {
      const [items, total] = await this.prisma.$transaction([
        this.prisma.property.findMany({ where, orderBy, skip, take: dto.pageSize, include: propertyInclude }),
        this.prisma.property.count({ where }),
      ]);
      return paginate(items.map((item) => this.mapper.toPublic(item)), total, dto.page, dto.pageSize);
    }

    // Prefiltro por caja en SQL + punto-en-polígono en memoria. Sustituible por PostGIS (ST_Contains).
    const candidates = await this.prisma.property.findMany({
      where,
      orderBy,
      take: POLYGON_CANDIDATE_LIMIT,
      select: { id: true, latitude: true, longitude: true },
    });
    const matching = candidates
      .filter((c) => c.latitude !== null && c.longitude !== null)
      .filter((c) => isPointInPolygon({ latitude: c.latitude!, longitude: c.longitude! }, polygon))
      .map((c) => c.id);
    const pageIds = matching.slice(skip, skip + dto.pageSize);
    const rows = await this.prisma.property.findMany({ where: { id: { in: pageIds } }, include: propertyInclude });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const items = pageIds.flatMap((id) => (byId.has(id) ? [this.mapper.toPublic(byId.get(id)!)] : []));
    return paginate(items, matching.length, dto.page, dto.pageSize);
  }

  /**
   * Marcadores de TODOS los resultados filtrados, en el mismo orden que el listado,
   * para que el mapa y la paginación del listado coincidan.
   */
  async mapPoints(dto: CatalogQueryDto): Promise<{ items: CatalogMapPointDto[]; total: number; truncated: boolean }> {
    const { where, orderBy, polygon } = CatalogQueryBuilder.fromDto(dto);
    const rows = await this.prisma.property.findMany({
      where: { AND: [where, { latitude: { not: null } }, { longitude: { not: null } }] },
      orderBy,
      take: polygon ? POLYGON_CANDIDATE_LIMIT : MAP_POINTS_LIMIT + 1,
      select: { id: true, slug: true, title: true, operation: true, salePrice: true, rentPrice: true, latitude: true, longitude: true },
    });
    const matching = polygon
      ? rows.filter((row) => isPointInPolygon({ latitude: row.latitude!, longitude: row.longitude! }, polygon))
      : rows;
    const items = matching.slice(0, MAP_POINTS_LIMIT).map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      operation: toPublicOperation(row.operation),
      price: (row.operation === Operation.arriendo ? row.rentPrice : row.salePrice ?? row.rentPrice) ?? 0,
      latitude: Math.round(row.latitude! * 1000) / 1000,
      longitude: Math.round(row.longitude! * 1000) / 1000,
    }));
    return { items, total: matching.length, truncated: matching.length > MAP_POINTS_LIMIT };
  }

  async findBySlug(slug: string): Promise<PublicPropertyDto> {
    const property = await this.prisma.property.findFirst({
      where: { OR: [{ slug }, { id: slug }], ...PUBLIC_PROPERTY_WHERE },
      include: propertyInclude,
    });
    if (!property) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
    return this.mapper.toPublic(property);
  }

  /** Propiedades relacionadas: misma ciudad o mismo tipo, destacadas primero. */
  async related(slug: string, limit: number): Promise<PublicPropertyDto[]> {
    const base = await this.prisma.property.findFirst({
      where: { OR: [{ slug }, { id: slug }], ...PUBLIC_PROPERTY_WHERE },
      select: { id: true, city: true, propertyType: true },
    });
    if (!base) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
    const items = await this.prisma.property.findMany({
      where: {
        ...PUBLIC_PROPERTY_WHERE,
        id: { not: base.id },
        OR: [{ city: base.city }, ...(base.propertyType ? [{ propertyType: base.propertyType }] : [])],
      },
      orderBy: [{ featured: 'desc' }, { publishedAt: 'desc' }],
      take: limit,
      include: propertyInclude,
    });
    return items.map((item) => this.mapper.toPublic(item));
  }

  /** Comodidades presentes en el catálogo publicado (para construir filtros). */
  async amenities(): Promise<string[]> {
    return (await this.facets()).amenities;
  }

  /** Ciudades, barrios y comodidades del catálogo publicado (buscador y filtros). */
  async facets(): Promise<{ cities: string[]; neighborhoods: string[]; amenities: string[] }> {
    const rows = await this.prisma.property.findMany({
      where: PUBLIC_PROPERTY_WHERE,
      select: { city: true, neighborhood: true, amenities: true },
    });
    const sorted = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    return {
      cities: sorted(rows.map((row) => row.city)),
      neighborhoods: sorted(rows.map((row) => row.neighborhood)),
      amenities: sorted(rows.flatMap((row) => row.amenities)),
    };
  }
}
