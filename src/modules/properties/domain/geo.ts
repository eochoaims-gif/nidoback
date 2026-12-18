export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Formato del frontend (parámetro `area`): "lat,lng;lat,lng;…". Devuelve null si no es un polígono válido. */
export function parsePolygon(value: string | undefined): GeoPoint[] | null {
  if (!value) return null;
  const points = value
    .split(';')
    .map((pair) => pair.split(',').map(Number))
    .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)
    .map(([latitude, longitude]) => ({ latitude, longitude }));
  return points.length >= 3 && points.length <= 200 ? points : null;
}

/** "south,west,north,east" (vista actual del mapa). */
export function parseBoundingBox(value: string | undefined): BoundingBox | null {
  if (!value) return null;
  const [south, west, north, east] = value.split(',').map(Number);
  if (![south, west, north, east].every(Number.isFinite) || south > north || west > east) return null;
  return { south, west, north, east };
}

export function boundingBoxOf(points: readonly GeoPoint[]): BoundingBox {
  return {
    south: Math.min(...points.map((point) => point.latitude)),
    north: Math.max(...points.map((point) => point.latitude)),
    west: Math.min(...points.map((point) => point.longitude)),
    east: Math.max(...points.map((point) => point.longitude)),
  };
}

/** Ray casting. Suficiente para las áreas dibujadas en el mapa (escala ciudad). */
export function isPointInPolygon(point: GeoPoint, polygon: readonly GeoPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    const intersects =
      a.latitude > point.latitude !== b.latitude > point.latitude &&
      point.longitude < ((b.longitude - a.longitude) * (point.latitude - a.latitude)) / (b.latitude - a.latitude) + a.longitude;
    if (intersects) inside = !inside;
  }
  return inside;
}
