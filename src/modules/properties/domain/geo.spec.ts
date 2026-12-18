import { isPointInPolygon, parseBoundingBox, parsePolygon } from './geo';

describe('geo', () => {
  const square = parsePolygon('47.3,8.5;47.4,8.5;47.4,8.6;47.3,8.6')!;

  it('interpreta el polígono del frontend', () => {
    expect(square).toHaveLength(4);
    expect(parsePolygon('47.3,8.5;47.4,8.5')).toBeNull();
    expect(parsePolygon('abc')).toBeNull();
  });

  it('detecta puntos dentro y fuera', () => {
    expect(isPointInPolygon({ latitude: 47.37, longitude: 8.54 }, square)).toBe(true);
    expect(isPointInPolygon({ latitude: 46.2, longitude: 6.14 }, square)).toBe(false);
  });

  it('valida la caja de la vista del mapa', () => {
    expect(parseBoundingBox('47.3,8.5,47.4,8.6')).toEqual({ south: 47.3, west: 8.5, north: 47.4, east: 8.6 });
    expect(parseBoundingBox('47.4,8.5,47.3,8.6')).toBeNull();
  });
});
