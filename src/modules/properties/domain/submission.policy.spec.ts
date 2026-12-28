import { Operation, PropertyType } from '../../../generated/prisma/client';
import { getSubmissionIssues } from './submission.policy';

const complete = {
  operation: Operation.venta,
  propertyType: PropertyType.casa,
  title: 'Villa Arce',
  salePrice: 2_750_000,
  rentPrice: null,
  contactName: 'Maja',
  contactEmail: 'maja@example.com',
  area: 245,
  yearBuilt: 2020,
  description: 'Una descripción suficientemente larga.',
  address: 'Bahnhofstrasse 1',
  city: 'Zürich',
  latitude: 47.37,
  longitude: 8.54,
};

describe('getSubmissionIssues', () => {
  it('no devuelve incidencias para un anuncio completo', () => {
    expect(getSubmissionIssues(complete, 1)).toEqual([]);
  });

  it('exige ambos precios cuando la operación es "ambas"', () => {
    expect(getSubmissionIssues({ ...complete, operation: Operation.ambas }, 1)).toEqual(['rentPrice']);
  });

  it('detecta descripción corta, ubicación e imágenes', () => {
    const issues = getSubmissionIssues({ ...complete, description: 'corta', latitude: null }, 0);
    expect(issues).toEqual(expect.arrayContaining(['description', 'mapPoint', 'images']));
  });

  it('un terreno necesita la superficie de la parcela, no la construida', () => {
    const land = { ...complete, propertyType: PropertyType.terreno, area: null, yearBuilt: null };
    expect(getSubmissionIssues({ ...land, lotArea: 900 }, 1)).toEqual([]);
    expect(getSubmissionIssues({ ...land, lotArea: 0 }, 1)).toEqual(['lotArea']);
    expect(getSubmissionIssues({ ...land, area: 80 }, 1)).toEqual(['lotArea']);
    expect(getSubmissionIssues({ ...complete, area: null, lotArea: 900 }, 1)).toEqual(['area']);
  });
});
