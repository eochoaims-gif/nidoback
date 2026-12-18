import { Operation, Prisma } from '../../../generated/prisma/client';
import { boundingBoxOf, parseBoundingBox, parsePolygon, type BoundingBox, type GeoPoint } from '../domain/geo';
import type { CatalogQueryDto } from './catalog-query.dto';
import { amenityName, PUBLIC_PROPERTY_WHERE, toPropertyType, type OperationCode, type PropertySortCode } from '../contract-codes';

export interface CatalogQuery {
  where: Prisma.PropertyWhereInput;
  orderBy: Prisma.PropertyOrderByWithRelationInput[];
  /** Si existe, el servicio filtra además por punto-en-polígono. */
  polygon: GeoPoint[] | null;
}

/**
 * Patrón Builder: traduce los filtros del catálogo a una consulta Prisma.
 * Aislado y sin dependencias para poder probarlo de forma unitaria.
 */
export class CatalogQueryBuilder {
  private readonly conditions: Prisma.PropertyWhereInput[] = [PUBLIC_PROPERTY_WHERE];
  private orderBy: Prisma.PropertyOrderByWithRelationInput[] = [];
  private polygon: GeoPoint[] | null = null;

  static fromDto(dto: CatalogQueryDto): CatalogQuery {
    return new CatalogQueryBuilder()
      .operation(dto.operation)
      .price(dto.operation, dto.minPrice, dto.maxPrice)
      .location(dto.city)
      .area(dto.area)
      .viewport(dto.bbox)
      .types(dto.type?.map(toPropertyType))
      .rooms(dto.minBedrooms, dto.minBathrooms)
      .amenities(dto.amenities?.map(amenityName))
      .featured(dto.featured)
      .ids(dto.ids)
      .sort(dto.sort ?? 'relevance', dto.operation)
      .build();
  }

  operation(operation?: OperationCode): this {
    if (operation === 'sale') this.conditions.push({ operation: { in: [Operation.venta, Operation.ambas] } });
    if (operation === 'rent') this.conditions.push({ operation: { in: [Operation.arriendo, Operation.ambas] } });
    return this;
  }

  /** Como en el frontend, el rango de precio solo aplica con una operación definida. */
  price(operation: OperationCode | undefined, min?: number, max?: number): this {
    if (!operation || (min === undefined && max === undefined)) return this;
    const range: Prisma.IntNullableFilter = {};
    if (min !== undefined) range.gte = min;
    if (max !== undefined) range.lte = max;
    this.conditions.push(operation === 'sale' ? { salePrice: range } : { rentPrice: range });
    return this;
  }

  location(text?: string): this {
    if (!text) return this;
    this.conditions.push({
      OR: [
        { city: { contains: text, mode: 'insensitive' } },
        { neighborhood: { contains: text, mode: 'insensitive' } },
        { postalCode: { startsWith: text } },
      ],
    });
    return this;
  }

  area(value?: string): this {
    const polygon = parsePolygon(value);
    if (!polygon) return this;
    this.polygon = polygon;
    return this.withinBox(boundingBoxOf(polygon));
  }

  viewport(value?: string): this {
    const box = parseBoundingBox(value);
    return box ? this.withinBox(box) : this;
  }

  types(types?: string[]): this {
    if (types?.length) this.conditions.push({ propertyType: { in: types as Prisma.EnumPropertyTypeNullableFilter['in'] } });
    return this;
  }

  rooms(minBedrooms?: number, minBathrooms?: number): this {
    if (minBedrooms) this.conditions.push({ bedrooms: { gte: minBedrooms } });
    if (minBathrooms) this.conditions.push({ bathrooms: { gte: minBathrooms } });
    return this;
  }

  amenities(amenities?: string[]): this {
    if (amenities?.length) this.conditions.push({ amenities: { hasEvery: amenities } });
    return this;
  }

  featured(onlyFeatured?: boolean): this {
    if (onlyFeatured) this.conditions.push({ featured: true });
    return this;
  }

  ids(ids?: string[]): this {
    if (ids?.length) this.conditions.push({ OR: [{ id: { in: ids } }, { slug: { in: ids } }] });
    return this;
  }

  sort(order: PropertySortCode, operation?: OperationCode): this {
    const priceField = operation === 'rent' ? 'rentPrice' : 'salePrice';
    switch (order) {
      case 'price_asc':
      case 'price_desc': {
        const sort = order === 'price_asc' ? 'asc' : 'desc';
        this.orderBy = [{ [priceField]: { sort, nulls: 'last' } }];
        if (!operation) this.orderBy.push({ rentPrice: { sort, nulls: 'last' } });
        break;
      }
      case 'area_desc':
        this.orderBy = [{ area: { sort: 'desc', nulls: 'last' } }];
        break;
      case 'newest':
        this.orderBy = [{ publishedAt: { sort: 'desc', nulls: 'last' } }];
        break;
      default:
        this.orderBy = [{ featured: 'desc' }, { publishedAt: { sort: 'desc', nulls: 'last' } }];
    }
    this.orderBy.push({ id: 'asc' }); // orden estable para la paginación
    return this;
  }

  build(): CatalogQuery {
    return { where: { AND: this.conditions }, orderBy: this.orderBy, polygon: this.polygon };
  }

  private withinBox(box: BoundingBox): this {
    this.conditions.push({
      latitude: { gte: box.south, lte: box.north },
      longitude: { gte: box.west, lte: box.east },
    });
    return this;
  }
}
