import { PropertyType } from '../../../generated/prisma/client';
import { clearNotApplicable, countOf, notApplicableFields, rulesOf, TYPE_DEPENDENT_FIELDS } from './property-type.rules';

const full = Object.fromEntries(TYPE_DEPENDENT_FIELDS.map((field) => [field, field === 'heating' || field === 'energyRating' ? 'x' : 2]));

describe('Reglas por tipo de inmueble', () => {
  it.each([PropertyType.casa, PropertyType.apartamento, PropertyType.loft, PropertyType.penthouse, null, undefined])('%s admite todas las características', (type) => {
    expect(notApplicableFields(type, full)).toEqual([]);
    expect(clearNotApplicable(type)).toEqual({});
  });

  it('un terreno no admite nada propio de un edificio y necesita la superficie de la parcela', () => {
    expect(notApplicableFields(PropertyType.terreno, full)).toEqual([...TYPE_DEPENDENT_FIELDS]);
    expect(rulesOf(PropertyType.terreno).requiredArea).toBe('lotArea');
  });

  it('un local no admite dormitorios ni salones, pero sí baños', () => {
    expect(notApplicableFields(PropertyType.comercial, full)).toEqual(['bedrooms', 'livingRooms']);
  });

  it('cero, vacío y null son «sin dato», no un error; un negativo sí es un dato', () => {
    expect(notApplicableFields(PropertyType.terreno, { bedrooms: 0, bathrooms: null, heating: '', parking: undefined })).toEqual([]);
    expect(notApplicableFields(PropertyType.terreno, { floor: -1 })).toEqual(['floor']);
  });

  it('vacía cada campo con el valor que admite su columna', () => {
    expect(clearNotApplicable(PropertyType.terreno)).toMatchObject({ bedrooms: null, floor: null, heating: '', energyRating: '' });
  });

  it('la API siempre devuelve un número', () => {
    expect(countOf('bedrooms', null)).toBe(0);
    expect(countOf('bedrooms', 3)).toBe(3);
    expect(countOf('kitchens', null, PropertyType.casa)).toBe(1);
    expect(countOf('kitchens', 0, PropertyType.casa)).toBe(0);
    expect(countOf('kitchens', null, PropertyType.terreno)).toBe(0);
  });
});
