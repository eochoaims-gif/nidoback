import type { Property } from '../../../generated/prisma/client';
import { diffLiveEdit } from './live-edit.policy';

const property = {
  title: 'Casa', salePrice: 500_000, city: 'Zürich', latitude: 47.3, longitude: 8.5, area: 80, floor: null,
  amenities: ['Balcón', 'Garaje'], contactName: 'Ana', contactEmail: 'ana@nido.test',
} as Property;

describe('diffLiveEdit', () => {
  it('ignora lo que no cambia, también con otro orden en las listas', () => {
    expect(diffLiveEdit(property, { ...property, amenities: ['Garaje', 'Balcón'] })).toEqual({ data: {}, reviewFields: [], changes: [] });
  });

  it('separa los cambios inmediatos de los que exigen revisión', () => {
    const edit = diffLiveEdit(property, { salePrice: 480_000, city: 'Bern', latitude: 46.9, longitude: 7.4, floor: 2 });
    expect(edit.reviewFields).toEqual(['city', 'mapPoint', 'floor']);
    expect(edit.changes).toEqual([{ field: 'salePrice', from: 500_000, to: 480_000 }]);
  });

  it('no copia los datos de contacto al historial', () => {
    const edit = diffLiveEdit(property, { contactName: 'Eva', contactEmail: 'eva@nido.test' });
    expect(edit.changes).toEqual([{ field: 'contact' }]);
    expect(edit.data).toEqual({ contactName: 'Eva', contactEmail: 'eva@nido.test' });
  });
});
