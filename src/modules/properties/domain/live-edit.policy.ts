import { PropertyStatus } from '../../../generated/prisma/client';
import type { FullProperty, PropertyData } from '../property-record';
import { countOf, isCountField } from './property-type.rules';

/**
 * Edición de un anuncio que ya pasó por revisión (publicado o pausado por su dueño): lo que identifica
 * al inmueble exige volver a revisión; el resto se guarda al instante y queda en el historial.
 */
export const LIVE_STATUSES: readonly PropertyStatus[] = [PropertyStatus.published, PropertyStatus.paused];

/** Columna → nombre del campo en el contrato. */
const REVIEW_FIELDS = {
  operation: 'operation', propertyType: 'propertyType',
  address: 'address', postalCode: 'postalCode', city: 'city', neighborhood: 'neighborhood', latitude: 'mapPoint', longitude: 'mapPoint',
  area: 'area', lotArea: 'lotArea', bedrooms: 'bedrooms', bathrooms: 'bathrooms', halfBathrooms: 'halfBathrooms',
  livingRooms: 'livingRooms', kitchens: 'kitchens', parking: 'parking', floor: 'floor', yearBuilt: 'yearBuilt',
} as const satisfies Partial<Record<keyof FullProperty, string>>;

const INSTANT_FIELDS = {
  title: 'title', salePrice: 'salePrice', rentPrice: 'rentPrice', description: 'description',
  amenities: 'amenities', characteristics: 'characteristics', heating: 'heating', energyRating: 'energyRating',
  contactName: 'contact', contactEmail: 'contact', contactPhone: 'contact', whatsappPhone: 'contact', useRegistrationContact: 'contact',
} as const satisfies Partial<Record<keyof FullProperty, string>>;

/** `media` = imágenes, vídeos y documentos, que se guardan en sus propias rutas. */
export type ReviewField = (typeof REVIEW_FIELDS)[keyof typeof REVIEW_FIELDS] | 'media';
export type InstantField = (typeof INSTANT_FIELDS)[keyof typeof INSTANT_FIELDS];

/**
 * `from` y `to` faltan en `contact`: los datos personales no se copian al historial. También en los campos que
 * exigen revisión y en `media`, que solo se registran al editar un anuncio suspendido.
 */
export interface PropertyFieldChange {
  field: InstantField | ReviewField;
  from?: string | number | string[] | null;
  to?: string | number | string[] | null;
}

export interface LiveEdit {
  /** Solo las columnas que cambian. */
  data: PropertyData;
  reviewFields: ReviewField[];
  changes: PropertyFieldChange[];
}

export type PropertyEditing = 'full' | 'partial' | 'none';

const same = (left: unknown, right: unknown): boolean =>
  Array.isArray(left) && Array.isArray(right)
    ? left.length === right.length && [...left].sort().every((item, index) => item === [...right].sort()[index])
    : left === right;

/** Un recuento sin indicar equivale al número que la API devuelve por él: reenviarlo no es un cambio. */
const comparable = (key: string, value: unknown): unknown => (isCountField(key) && value === null ? countOf(key, null) : value);

/** Compara lo guardado con lo recibido: el formulario envía todos los campos, también los que no cambian. */
export function diffLiveEdit(property: FullProperty, input: PropertyData): LiveEdit {
  const changed = (Object.keys(input) as (keyof PropertyData)[]).filter((key) => !same(comparable(key, property[key]), comparable(key, input[key])));
  const reviewFields = new Set<ReviewField>();
  const changes = new Map<InstantField, PropertyFieldChange>();
  for (const key of changed) {
    if (key in INSTANT_FIELDS) {
      const field = INSTANT_FIELDS[key as keyof typeof INSTANT_FIELDS];
      changes.set(field, field === 'contact'
        ? { field }
        : { field, from: property[key] as PropertyFieldChange['from'], to: input[key] as PropertyFieldChange['to'] });
    } else {
      // Un campo sin clasificar se trata como sensible.
      reviewFields.add(REVIEW_FIELDS[key as keyof typeof REVIEW_FIELDS] ?? (key as ReviewField));
    }
  }
  return {
    data: Object.fromEntries(changed.map((key) => [key, input[key]])),
    reviewFields: [...reviewFields],
    changes: [...changes.values()],
  };
}
