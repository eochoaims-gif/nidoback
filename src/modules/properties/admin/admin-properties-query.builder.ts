import { BadRequestException } from '@nestjs/common';
import { MediaKind, type Prisma } from '../../../generated/prisma/client';
import { rangeEnd, rangeStart } from '../../../common/utils/date-range';
import { pendingCheckWhere } from '../domain/sensitive-changes';
import type { AdminPropertiesFilterDto, AdminPropertySortField } from './admin-properties.dto';

/** Traduce los filtros del listado de administración. Lanza `INVALID_RANGE` si un rango está invertido. */
export function buildAdminPropertiesWhere(filter: AdminPropertiesFilterDto): Prisma.PropertyWhereInput {
  assertRange('price', filter.minPrice, filter.maxPrice);
  assertRange('bedrooms', filter.minBedrooms, filter.maxBedrooms);
  assertRange('area', filter.minArea, filter.maxArea);
  assertRange('created', time(filter.createdFrom), time(filter.createdTo));
  assertRange('published', time(filter.publishedFrom), time(filter.publishedTo));

  const and: Prisma.PropertyWhereInput[] = [];
  if (filter.q) {
    const text = { contains: filter.q, mode: 'insensitive' } as const;
    and.push({
      OR: [
        { id: filter.q },
        { title: text }, { city: text }, { neighborhood: text }, { address: text }, { postalCode: text }, { slug: text },
        { owner: { OR: [{ name: text }, { email: text }, { advertiser: { companyName: text } }] } },
      ],
    });
  }
  if (filter.minPrice !== undefined || filter.maxPrice !== undefined) {
    const range = { gte: filter.minPrice, lte: filter.maxPrice };
    and.push({ OR: [{ salePrice: range }, { rentPrice: range }] });
  }
  const advertiser: Prisma.AdvertiserProfileWhereInput = {
    ...(filter.advertiserKind?.length ? { kind: { in: filter.advertiserKind } } : {}),
    ...(filter.verificationStatus?.length ? { verificationStatus: { in: filter.verificationStatus } } : {}),
    ...(filter.planId ? { planId: filter.planId } : {}),
  };
  if (Object.keys(advertiser).length) and.push({ owner: { advertiser } });
  if (filter.hasImages !== undefined) {
    and.push({ media: { [filter.hasImages ? 'some' : 'none']: { kind: MediaKind.image } } });
  }
  if (filter.pendingCheck !== undefined) and.push(filter.pendingCheck ? pendingCheckWhere : { NOT: pendingCheckWhere });
  if (filter.createdFrom) and.push({ createdAt: { gte: rangeStart(filter.createdFrom) } });
  if (filter.createdTo) and.push({ createdAt: rangeEnd(filter.createdTo) });
  if (filter.publishedFrom) and.push({ publishedAt: { gte: rangeStart(filter.publishedFrom) } });
  if (filter.publishedTo) and.push({ publishedAt: rangeEnd(filter.publishedTo) });

  return {
    ...(filter.status?.length ? { status: { in: filter.status } } : {}),
    ...(filter.operation?.length ? { operation: { in: filter.operation } } : {}),
    ...(filter.propertyType?.length ? { propertyType: { in: filter.propertyType } } : {}),
    ...(filter.city ? { city: { equals: filter.city, mode: 'insensitive' } } : {}),
    ...(filter.postalCode ? { postalCode: { startsWith: filter.postalCode } } : {}),
    ...(filter.ownerId ? { ownerId: filter.ownerId } : {}),
    ...(filter.featured !== undefined ? { featured: filter.featured } : {}),
    ...(filter.minBedrooms !== undefined || filter.maxBedrooms !== undefined ? { bedrooms: { gte: filter.minBedrooms, lte: filter.maxBedrooms } } : {}),
    ...(filter.minArea !== undefined || filter.maxArea !== undefined ? { area: { gte: filter.minArea, lte: filter.maxArea } } : {}),
    ...(filter.updatedBefore ? { updatedAt: { lt: rangeStart(filter.updatedBefore) } } : {}),
    // Los anuncios sin vencimiento (null) nunca cumplen la comparación.
    ...(filter.expiresBefore ? { expiresAt: rangeEnd(filter.expiresBefore) } : {}),
    ...(and.length ? { AND: and } : {}),
  };
}

/** Orden siempre determinista (`id` como último criterio); los valores vacíos van al final. */
export function buildAdminPropertiesOrderBy(sortBy: AdminPropertySortField, sort: 'asc' | 'desc'): Prisma.PropertyOrderByWithRelationInput[] {
  const nullsLast = { sort, nulls: 'last' } as const;
  const orderBy: Record<AdminPropertySortField, Prisma.PropertyOrderByWithRelationInput[]> = {
    updatedAt: [{ updatedAt: sort }],
    createdAt: [{ createdAt: sort }],
    title: [{ title: sort }],
    publishedAt: [{ publishedAt: nullsLast }],
    expiresAt: [{ expiresAt: nullsLast }],
    price: [{ salePrice: nullsLast }, { rentPrice: nullsLast }],
  };
  return [...orderBy[sortBy], { id: 'asc' }];
}

const time = (value: string | undefined) => (value === undefined ? undefined : rangeStart(value).getTime());

function assertRange(field: string, min: number | undefined, max: number | undefined): void {
  if (min !== undefined && max !== undefined && min > max) {
    throw new BadRequestException({ code: 'INVALID_RANGE', message: `Rango no válido en ${field}: el mínimo supera al máximo.`, field });
  }
}
