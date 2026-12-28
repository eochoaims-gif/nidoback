import { Prisma, type Property, type PropertyContact, type PropertyDetail } from '../../generated/prisma/client';
import { currentNote, latestModeration } from './domain/property-moderation';

/**
 * Un anuncio se guarda en `Property` (listados y buscador), `PropertyDetail` y `PropertyContact`.
 * Este módulo es el ÚNICO que conoce el reparto: el resto del código trabaja con el anuncio completo.
 */
type Detail = Omit<PropertyDetail, 'propertyId'>;
type Contact = Omit<PropertyContact, 'propertyId'>;

/** Anuncio completo, con los campos de las tres tablas al mismo nivel. */
export type FullProperty = Property & Detail & Contact;
/** Datos que se guardan (solo los que cambian). */
export type PropertyData = Partial<Omit<FullProperty, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>;

/** Relaciones que forman el anuncio completo. */
export const recordInclude = { detail: true, contact: true, moderationLogs: latestModeration } satisfies Prisma.PropertyInclude;

const EMPTY_DETAIL: Detail = {
  description: '', surroundings: '', characteristics: [], highlights: [], heating: '', energyRating: '',
  halfBathrooms: null, livingRooms: null, kitchens: null, yearBuilt: null, floor: null,
};
const EMPTY_CONTACT: Contact = { contactName: '', contactEmail: '', contactPhone: '', whatsappPhone: '', useRegistrationContact: false };

interface PropertyParts {
  detail: PropertyDetail | null;
  contact: PropertyContact | null;
  moderationLogs: { note: string | null }[];
}

/** Une las tablas y añade la observación de moderación vigente. */
export function toFullProperty<T extends Property & PropertyParts>(row: T): Omit<T, keyof PropertyParts> & Detail & Contact & { moderationNote: string | null } {
  const { detail, contact, moderationLogs, ...property } = row;
  return { ...property, ...withoutId(detail, EMPTY_DETAIL), ...withoutId(contact, EMPTY_CONTACT), moderationNote: currentNote(moderationLogs) };
}

function withoutId<T extends object>(row: (T & { propertyId: string }) | null, empty: T): T {
  if (!row) return empty;
  const { propertyId: _propertyId, ...fields } = row;
  return fields as unknown as T;
}

export interface SplitPropertyData {
  property: Partial<Property>;
  detail: Partial<Detail>;
  contact: Partial<Contact>;
}

/** Reparte los datos entre las tablas. */
export function splitPropertyData(data: PropertyData): SplitPropertyData {
  const split: SplitPropertyData = { property: {}, detail: {}, contact: {} };
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    const part = key in EMPTY_DETAIL ? split.detail : key in EMPTY_CONTACT ? split.contact : split.property;
    Object.assign(part, { [key]: value });
  }
  return split;
}

/** Para `property.create`: las tres tablas en una sola operación. */
export function toCreateData(data: PropertyData & Pick<Property, 'slug' | 'title'>): Omit<Prisma.PropertyCreateInput, 'owner'> {
  const { property, detail, contact } = splitPropertyData(data);
  return { ...property, slug: data.slug, title: data.title, detail: { create: detail }, contact: { create: contact } };
}

/**
 * Guarda los cambios si se cumple la condición (p. ej. que siga en el mismo estado). Devuelve `false` si no.
 * `Property` se actualiza siempre: bloquea la fila y cambia `updatedAt` aunque solo cambien los textos o el contacto.
 */
export async function updatePropertyIf(tx: Prisma.TransactionClient, id: string, condition: Prisma.PropertyWhereInput, data: PropertyData): Promise<boolean> {
  const { property, detail, contact } = splitPropertyData(data);
  const { count } = await tx.property.updateMany({ where: { AND: [{ id }, condition] }, data: { ...property, updatedAt: new Date() } });
  if (!count) return false;
  if (Object.keys(detail).length) {
    await tx.propertyDetail.upsert({ where: { propertyId: id }, create: { propertyId: id, ...detail }, update: detail });
  }
  if (Object.keys(contact).length) {
    await tx.propertyContact.upsert({ where: { propertyId: id }, create: { propertyId: id, ...contact }, update: contact });
  }
  return true;
}
