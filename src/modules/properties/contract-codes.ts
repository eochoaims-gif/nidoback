import { Operation, Prisma, PropertyStatus, PropertyType } from '../../generated/prisma/client';

/**
 * Códigos del contrato público de la API (en inglés), acordado con el frontend en
 * `nido-marketplace/src/services/properties/contracts.ts`.
 *
 * La base de datos conserva los valores del dominio en español (`venta`, `casa`, `Jardín`):
 * este módulo es el ÚNICO punto de conversión entre ambos.
 */

export type OperationCode = 'sale' | 'rent';
export type ListingOperationCode = OperationCode | 'both';
export type PublicPropertyTypeCode = 'house' | 'apartment' | 'loft' | 'penthouse';
export type PropertyTypeCode = PublicPropertyTypeCode | 'land' | 'commercial';
export type PropertySortCode = 'relevance' | 'newest' | 'price_asc' | 'price_desc' | 'area_desc';

export const OPERATION_CODES: readonly OperationCode[] = ['sale', 'rent'];
export const LISTING_OPERATION_CODES: readonly ListingOperationCode[] = ['sale', 'rent', 'both'];
/** Tipos que se pueden publicar hoy. `land`/`commercial` existen en el modelo pero no se aceptan aún. */
export const PROPERTY_TYPE_CODES: readonly PublicPropertyTypeCode[] = ['house', 'apartment', 'loft', 'penthouse'];
/** Todos los del modelo (respuestas). */
export const ALL_PROPERTY_TYPE_CODES: readonly PropertyTypeCode[] = [...PROPERTY_TYPE_CODES, 'land', 'commercial'];
export const PROPERTY_SORT_CODES: readonly PropertySortCode[] = ['relevance', 'newest', 'price_asc', 'price_desc', 'area_desc'];

export const AMENITY_CODES = [
  'balcony', 'terrace', 'garden', 'pool', 'gym', 'security', 'elevator', 'office',
  'coworking', 'parking', 'storage', 'laundry', 'ac',
] as const;
export type AmenityCode = (typeof AMENITY_CODES)[number];

const OPERATION_BY_CODE: Record<ListingOperationCode, Operation> = {
  sale: Operation.venta, rent: Operation.arriendo, both: Operation.ambas,
};
const CODE_BY_OPERATION: Record<Operation, ListingOperationCode> = {
  venta: 'sale', arriendo: 'rent', ambas: 'both',
};

const TYPE_BY_CODE: Record<PropertyTypeCode, PropertyType> = {
  house: PropertyType.casa,
  apartment: PropertyType.apartamento,
  loft: PropertyType.loft,
  penthouse: PropertyType.penthouse,
  land: PropertyType.terreno,
  commercial: PropertyType.comercial,
};
const CODE_BY_TYPE = Object.fromEntries(
  Object.entries(TYPE_BY_CODE).map(([code, type]) => [type, code]),
) as Record<PropertyType, PropertyTypeCode>;

/** Nombre guardado (español) ↔ código. Mismo mapa que `AMENITY_MESSAGE_KEYS` del frontend. */
const AMENITY_NAME_BY_CODE: Record<AmenityCode, string> = {
  balcony: 'Balcón',
  terrace: 'Terraza',
  garden: 'Jardín',
  pool: 'Piscina',
  gym: 'Gimnasio',
  security: 'Seguridad',
  elevator: 'Ascensor',
  office: 'Estudio',
  coworking: 'Coworking',
  parking: 'Estacionamiento',
  storage: 'Bodega',
  laundry: 'Lavandería',
  ac: 'Aire acondicionado',
};
const AMENITY_CODE_BY_NAME = new Map<string, AmenityCode>(
  Object.entries(AMENITY_NAME_BY_CODE).map(([code, name]) => [name.toLocaleLowerCase('es'), code as AmenityCode]),
);

export const toOperation = (code: ListingOperationCode): Operation => OPERATION_BY_CODE[code];
export const fromOperation = (operation: Operation): ListingOperationCode => CODE_BY_OPERATION[operation];

/** El catálogo público solo distingue venta y alquiler: «ambas» se muestra como venta. */
export const toPublicOperation = (operation: Operation): OperationCode =>
  operation === Operation.arriendo ? 'rent' : 'sale';

export const toPropertyType = (code: PropertyTypeCode): PropertyType => TYPE_BY_CODE[code];
export const fromPropertyType = (type: PropertyType | null): PropertyTypeCode | null => (type ? CODE_BY_TYPE[type] : null);

export const amenityName = (code: AmenityCode): string => AMENITY_NAME_BY_CODE[code];

/** Separa comodidades conocidas (código) de las escritas libremente por el anunciante. */
export function splitAmenities(names: readonly string[]): { amenities: AmenityCode[]; customAmenities: string[] } {
  const amenities: AmenityCode[] = [];
  const customAmenities: string[] = [];
  for (const name of names) {
    const code = AMENITY_CODE_BY_NAME.get(name.trim().toLocaleLowerCase('es'));
    if (code) amenities.push(code);
    else if (name.trim()) customAmenities.push(name.trim());
  }
  return { amenities: [...new Set(amenities)], customAmenities: [...new Set(customAmenities)] };
}

export function joinAmenities(codes: readonly AmenityCode[], custom: readonly string[] = []): string[] {
  return [...new Set([...codes.map(amenityName), ...custom.map((name) => name.trim()).filter(Boolean)])];
}

/**
 * Condición base de todo lo público (catálogo, ficha, mapa, facetas, tour):
 * publicado y de un tipo publicable. Así el frontend nunca recibe un tipo que no conoce.
 */
export const PUBLIC_PROPERTY_WHERE: Prisma.PropertyWhereInput = {
  status: PropertyStatus.published,
  propertyType: { in: PROPERTY_TYPE_CODES.map(toPropertyType) },
};
