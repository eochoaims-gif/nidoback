import { Injectable, NotFoundException } from '@nestjs/common';
import { PropertyStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { PublicPropertyDto } from '../properties/property.dto';
import { propertyInclude, PropertyMapper } from '../properties/property.mapper';

export interface FavoritesDto {
  /** Ids de todas las propiedades guardadas (también las que ya no están publicadas). */
  ids: string[];
  /** Propiedades publicadas, en orden de guardado (más recientes primero). */
  properties: PublicPropertyDto[];
}

@Injectable()
export class FavoritesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mapper: PropertyMapper,
  ) {}

  async list(userId: string): Promise<FavoritesDto> {
    const favorites = await this.prisma.favorite.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: { property: { include: propertyInclude } },
    });
    return {
      ids: favorites.map((favorite) => favorite.propertyId),
      properties: favorites
        .filter((favorite) => favorite.property.status === PropertyStatus.published)
        .map((favorite) => this.mapper.toPublic(favorite.property)),
    };
  }

  /** Idempotente: guardar dos veces no falla. */
  async add(userId: string, idOrSlug: string): Promise<FavoritesDto> {
    const property = await this.prisma.property.findFirst({
      where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }], status: PropertyStatus.published },
      select: { id: true },
    });
    if (!property) throw new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'Propiedad no encontrada.' });
    await this.prisma.favorite.upsert({
      where: { userId_propertyId: { userId, propertyId: property.id } },
      create: { userId, propertyId: property.id },
      update: {},
    });
    return this.list(userId);
  }

  async remove(userId: string, idOrSlug: string): Promise<FavoritesDto> {
    await this.prisma.favorite.deleteMany({ where: { userId, property: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] } } });
    return this.list(userId);
  }

  /** Fusiona los favoritos del navegador al iniciar sesión (ignora ids desconocidos). */
  async sync(userId: string, idsOrSlugs: string[]): Promise<FavoritesDto> {
    if (idsOrSlugs.length) {
      const properties = await this.prisma.property.findMany({
        where: { OR: [{ id: { in: idsOrSlugs } }, { slug: { in: idsOrSlugs } }], status: PropertyStatus.published },
        select: { id: true },
      });
      await this.prisma.favorite.createMany({
        data: properties.map((property) => ({ userId, propertyId: property.id })),
        skipDuplicates: true,
      });
    }
    return this.list(userId);
  }
}
