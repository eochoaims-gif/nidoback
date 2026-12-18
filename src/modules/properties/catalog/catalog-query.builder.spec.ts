import { Operation, PropertyStatus } from '../../../generated/prisma/client';
import { CatalogQueryBuilder } from './catalog-query.builder';
import { CatalogQueryDto } from './catalog-query.dto';

function dto(partial: Partial<CatalogQueryDto>): CatalogQueryDto {
  return Object.assign(new CatalogQueryDto(), partial);
}

describe('CatalogQueryBuilder', () => {
  it('muestra solo anuncios publicados de tipos publicables por defecto', () => {
    const query = CatalogQueryBuilder.fromDto(dto({}));
    expect(query.where).toEqual({
      AND: [{ status: PropertyStatus.published, propertyType: { in: ['casa', 'apartamento', 'loft', 'penthouse'] } }],
    });
    expect(query.polygon).toBeNull();
  });

  it('incluye anuncios "ambas" al filtrar por venta y aplica el precio de venta', () => {
    const query = CatalogQueryBuilder.fromDto(dto({ operation: 'sale', minPrice: 100, maxPrice: 900 }));
    expect(query.where.AND).toEqual(
      expect.arrayContaining([
        { operation: { in: [Operation.venta, Operation.ambas] } },
        { salePrice: { gte: 100, lte: 900 } },
      ]),
    );
  });

  it('ignora el rango de precio sin operación', () => {
    const query = CatalogQueryBuilder.fromDto(dto({ minPrice: 100 }));
    expect(JSON.stringify(query.where)).not.toContain('salePrice');
  });

  it('convierte el polígono en caja + filtro posterior', () => {
    const query = CatalogQueryBuilder.fromDto(dto({ area: '47.3,8.5;47.4,8.5;47.4,8.6' }));
    expect(query.polygon).toHaveLength(3);
    expect(query.where.AND).toEqual(
      expect.arrayContaining([{ latitude: { gte: 47.3, lte: 47.4 }, longitude: { gte: 8.5, lte: 8.6 } }]),
    );
  });

  it('ordena por precio de arriendo cuando la operación es arriendo', () => {
    const query = CatalogQueryBuilder.fromDto(dto({ operation: 'rent', sort: 'price_asc' }));
    expect(query.orderBy[0]).toEqual({ rentPrice: { sort: 'asc', nulls: 'last' } });
  });
});

describe('CatalogQueryBuilder · códigos del contrato', () => {
  it('traduce tipos y comodidades a los valores guardados', () => {
    const query = CatalogQueryBuilder.fromDto(dto({ type: ['house', 'land'], amenities: ['garden', 'ac'] }));
    expect(query.where.AND).toEqual(
      expect.arrayContaining([
        { propertyType: { in: ['casa', 'terreno'] } },
        { amenities: { hasEvery: ['Jardín', 'Aire acondicionado'] } },
      ]),
    );
  });
});
