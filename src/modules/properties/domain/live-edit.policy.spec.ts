import type { FullProperty } from '../property-record';
import { diffLiveEdit } from './live-edit.policy';

const property = {
  title: 'Casa', salePrice: 500_000, city: 'Zürich', latitude: 47.3, longitude: 8.5, area: 80, floor: null,
  amenities: ['Balcón', 'Garaje'], contactName: 'Ana', contactEmail: 'ana@nido.test',
} as FullProperty;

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

  it('reenviar el número que la API devuelve por un dato sin indicar no es un cambio', () => {
    const empty = { ...property, bedrooms: null, kitchens: null } as FullProperty;
    expect(diffLiveEdit(empty, { bedrooms: 0, kitchens: 1 }).reviewFields).toEqual([]);
    expect(diffLiveEdit(empty, { bedrooms: 1, kitchens: 0 }).reviewFields).toEqual(['bedrooms', 'kitchens']);
    expect(diffLiveEdit({ ...property, bedrooms: 2 } as FullProperty, { bedrooms: null }).reviewFields).toEqual(['bedrooms']);
  });
});
