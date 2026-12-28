import { Prisma } from '../../generated/prisma/client';
import { splitPropertyData, toCreateData, toFullProperty } from './property-record';

const columns = (fields: object) => Object.keys(fields).filter((field) => field !== 'propertyId').sort();

describe('Reparto del anuncio entre tablas', () => {
  it('cada columna de las tablas 1:1 va a la suya (falla si se añade una y no se reparte)', () => {
    const data = Object.fromEntries(
      [...Object.keys(Prisma.PropertyScalarFieldEnum), ...columns(Prisma.PropertyDetailScalarFieldEnum), ...columns(Prisma.PropertyContactScalarFieldEnum)].map((key) => [key, 'x']),
    );
    const { property, detail, contact } = splitPropertyData(data);
    expect(columns(detail)).toEqual(columns(Prisma.PropertyDetailScalarFieldEnum));
    expect(columns(contact)).toEqual(columns(Prisma.PropertyContactScalarFieldEnum));
    expect(columns(property)).toEqual(columns(Prisma.PropertyScalarFieldEnum));
  });

  it('guarda null, 0 y "" pero no lo que no llega', () => {
    expect(splitPropertyData({ title: undefined, floor: null, contactPhone: '', bedrooms: 0 })).toEqual({
      property: { bedrooms: 0 }, detail: { floor: null }, contact: { contactPhone: '' },
    });
    expect(splitPropertyData({})).toEqual({ property: {}, detail: {}, contact: {} });
  });

  it('al crear, las tres filas nacen juntas aunque no haya textos ni contacto', () => {
    expect(toCreateData({ slug: 's', title: 't' })).toEqual({ slug: 's', title: 't', detail: { create: {} }, contact: { create: {} } });
  });

  it('une las tablas; sin filas asociadas devuelve valores vacíos', () => {
    const row = { id: 'p1', title: 'Casa', detail: null, contact: null, moderationLogs: [] } as unknown as Parameters<typeof toFullProperty>[0];
    expect(toFullProperty(row)).toMatchObject({ id: 'p1', title: 'Casa', description: '', characteristics: [], floor: null, contactName: '', moderationNote: null });
    const complete = { ...row, detail: { propertyId: 'p1', description: 'Texto' }, contact: { propertyId: 'p1', contactName: 'Ana' }, moderationLogs: [{ note: 'Falta algo' }] };
    const full = toFullProperty(complete as unknown as typeof row);
    expect(full).toMatchObject({ description: 'Texto', contactName: 'Ana', moderationNote: 'Falta algo' });
    expect(full).not.toHaveProperty('propertyId');
    expect(full).not.toHaveProperty('detail');
  });
});
