import type { PrismaService } from '../../prisma/prisma.service';
import { AdminPropertiesService } from './admin/admin-properties.service';
import type { AdminPropertiesQueryDto } from './admin/admin-properties.dto';
import { CatalogService } from './catalog/catalog.service';
import type { CatalogQueryDto } from './catalog/catalog-query.dto';

/**
 * Los listados no agrupan la lectura y el recuento en una transacción: Prisma la cancela a los 5 s y, con una
 * conexión lenta, el listado respondía 500. El `$transaction` de prueba falla como lo hace Prisma al agotarla.
 */
function fakePrisma(rows: unknown[], total: number) {
  const calls: string[] = [];
  const later = <T>(name: string, value: T) => jest.fn(async () => {
    calls.push(`${name}:inicio`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    calls.push(`${name}:fin`);
    return value;
  });
  const property = { findMany: later('findMany', rows), count: later('count', total) };
  const prisma = { property, $transaction: jest.fn().mockRejectedValue(new Error('Transaction API error: expired transaction')) };
  return { prisma, property, calls };
}

const catalogOf = (prisma: unknown) =>
  new CatalogService(prisma as PrismaService, { toPublic: (row: { id: string }) => ({ id: row.id }) } as never);
const adminOf = (prisma: unknown) =>
  new AdminPropertiesService(prisma as PrismaService, {} as never, {} as never, {} as never, {} as never);

const catalogQuery = { page: 2, pageSize: 2 } as CatalogQueryDto;
const adminQuery = { page: 1, pageSize: 20, sortBy: 'updatedAt', sortOrder: 'desc' } as AdminPropertiesQueryDto;

describe('Listados con una conexión lenta', () => {
  it('el catálogo devuelve la página y el total sin abrir una transacción', async () => {
    const { prisma, property } = fakePrisma([{ id: 'c' }], 3);

    await expect(catalogOf(prisma).search(catalogQuery)).resolves.toEqual({
      items: [{ id: 'c' }], total: 3, page: 2, pageSize: 2, totalPages: 2,
    });
    expect(property.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 2, take: 2 }));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('la lectura y el recuento se piden a la vez, no uno tras otro', async () => {
    const { prisma, calls } = fakePrisma([], 0);

    await catalogOf(prisma).search(catalogQuery);

    expect(calls.slice(0, 2).sort()).toEqual(['count:inicio', 'findMany:inicio']);
  });

  it('el recuento usa el mismo filtro que la página', async () => {
    const { prisma, property } = fakePrisma([], 0);

    await adminOf(prisma).list({ ...adminQuery, q: 'lago' } as AdminPropertiesQueryDto);

    const [[page]] = property.findMany.mock.calls as unknown as [[{ where: unknown }]];
    const [[count]] = property.count.mock.calls as unknown as [[{ where: unknown }]];
    expect(count.where).toEqual(page.where);
  });

  it('el listado de administración vacío responde sin abrir una transacción', async () => {
    const { prisma } = fakePrisma([], 0);

    await expect(adminOf(prisma).list(adminQuery)).resolves.toMatchObject({ items: [], total: 0, page: 1 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['findMany', 'count'] as const)('si falla %s, el error llega y no se devuelve un listado a medias', async (failing) => {
    const { prisma, property } = fakePrisma([{ id: 'a' }], 1);
    property[failing].mockRejectedValueOnce(new Error('sin conexión'));

    await expect(catalogOf(prisma).search(catalogQuery)).rejects.toThrow('sin conexión');
  });
});
