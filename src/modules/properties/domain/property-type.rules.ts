import { PropertyType } from '../../../generated/prisma/client';

/** Características que no tienen sentido en todos los inmuebles. */
export const TYPE_DEPENDENT_FIELDS = [
  'bedrooms', 'bathrooms', 'halfBathrooms', 'livingRooms', 'kitchens', 'parking', 'floor', 'yearBuilt', 'heating', 'energyRating',
] as const;
export type TypeDependentField = (typeof TYPE_DEPENDENT_FIELDS)[number];

export interface PropertyTypeRules {
  /** Características que no se admiten: se guardan vacías. */
  notApplicable: readonly TypeDependentField[];
  /** Superficie obligatoria para enviar a revisión. */
  requiredArea: 'area' | 'lotArea';
}

const RESIDENTIAL: PropertyTypeRules = { notApplicable: [], requiredArea: 'area' };

/** Al añadir un tipo de inmueble, TypeScript obliga a definir aquí sus reglas. */
const RULES: Record<PropertyType, PropertyTypeRules> = {
  casa: RESIDENTIAL,
  apartamento: RESIDENTIAL,
  loft: RESIDENTIAL,
  penthouse: RESIDENTIAL,
  terreno: { notApplicable: TYPE_DEPENDENT_FIELDS, requiredArea: 'lotArea' },
  comercial: { notApplicable: ['bedrooms', 'livingRooms'], requiredArea: 'area' },
};

/** Sin tipo elegido todavía (borrador), se admite todo. */
export const rulesOf = (type: PropertyType | null | undefined): PropertyTypeRules => (type ? RULES[type] : RESIDENTIAL);

/** El formulario envía todos los campos: 0, "" y null significan «sin dato», no un dato que no aplica. */
const isBlank = (value: unknown): boolean => value === undefined || value === null || value === 0 || value === '';
const emptyValue = (field: TypeDependentField): '' | null => (field === 'heating' || field === 'energyRating' ? '' : null);

/** Campos con un dato que ese tipo de inmueble no admite. */
export function notApplicableFields(type: PropertyType | null | undefined, data: Partial<Record<TypeDependentField, unknown>>): TypeDependentField[] {
  return rulesOf(type).notApplicable.filter((field) => !isBlank(data[field]));
}

/** Valores vacíos de lo que no aplica: al cambiar de tipo no quedan datos del anterior. */
export function clearNotApplicable(type: PropertyType | null | undefined): Partial<Record<TypeDependentField, '' | null>> {
  return Object.fromEntries(rulesOf(type).notApplicable.map((field) => [field, emptyValue(field)]));
}

/** El contrato de la API devuelve siempre un número en estos campos. */
const COUNT_DEFAULTS = { bedrooms: 0, bathrooms: 0, halfBathrooms: 0, livingRooms: 1, kitchens: 1, parking: 0 } as const;
export type CountField = keyof typeof COUNT_DEFAULTS;

export const isCountField = (field: string): field is CountField => field in COUNT_DEFAULTS;
export const countOf = (field: CountField, value: number | null, type?: PropertyType | null): number =>
  value ?? (rulesOf(type).notApplicable.includes(field) ? 0 : COUNT_DEFAULTS[field]);
