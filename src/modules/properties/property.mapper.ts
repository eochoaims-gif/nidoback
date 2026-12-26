import type { PropertyEditing } from './domain/live-edit.policy';
import { Injectable } from '@nestjs/common';
import { whatsappNumber } from '../../common/utils/phone';
import { MediaKind, Operation, Prisma, type PropertyStatus } from '../../generated/prisma/client';
import { FilesService } from '../storage/files.service';
import { PropertyStatusMachine, type StatusActor } from './domain/property-status.machine';
import { getCompletionPercentage, getSubmissionIssues, type SubmissionIssue } from './domain/submission.policy';
import {
  fromOperation, fromPropertyType, splitAmenities, toPublicOperation,
  type AmenityCode, type ListingOperationCode, type OperationCode, type PropertyTypeCode,
} from './contract-codes';

/** Ruta (relativa al prefijo de la API) para descargar un archivo privado del anuncio. */
export const advertiserMediaPath = (propertyId: string, mediaId: string) =>
  `/advertiser/properties/${propertyId}/media/${mediaId}/file`;

export const propertyInclude = {
  media: { include: { file: true }, orderBy: [{ kind: 'asc' }, { position: 'asc' }] },
  owner: { select: { phone: true, advertiser: { select: { kind: true, companyName: true } } } },
  virtualTour: { select: { id: true } },
} satisfies Prisma.PropertyInclude;

export type PropertyWithRelations = Prisma.PropertyGetPayload<{ include: typeof propertyInclude }>;

export interface MediaDto {
  id: string;
  kind: MediaKind;
  position: number;
  /** null para documentos privados: se descargan con el endpoint autenticado. */
  url: string | null;
  originalName: string | null;
  mimeType: string | null;
  size: number | null;
}

/**
 * Vista pública (catálogo y ficha): `PublicPropertyDto` del contrato del frontend
 * (src/services/properties/contracts.ts) más campos adicionales que la ficha aprovecha.
 */
export interface PublicPropertyDto {
  id: string;
  slug: string;
  title: string;
  operation: OperationCode;
  type: PropertyTypeCode | null;
  /** CHF; mensual si `operation` es `rent`. */
  price: number;
  currency: 'CHF';
  /** Gastos accesorios mensuales (Nebenkosten). */
  serviceCharges: number | null;
  city: string;
  neighborhood: string;
  /** Ubicación aproximada (~100 m), nunca la dirección exacta. */
  location: { latitude: number; longitude: number } | null;
  area: number;
  lotArea: number | null;
  bedrooms: number;
  bathrooms: number;
  parking: number;
  yearBuilt: number | null;
  floor: number | null;
  images: string[];
  badge: string | null;
  featured: boolean;
  description: string;
  highlights: string[];
  amenities: AmenityCode[];
  surroundings: string;
  contact: { name: string; role: string; email: string; phone: string | null; whatsapp: string | null };
  publishedAt: string | null;
  // Adicionales (no rompen el contrato):
  /** Operación real del anuncio (`both` = venta y alquiler). */
  listingOperation: ListingOperationCode;
  salePrice: number | null;
  rentPrice: number | null;
  halfBathrooms: number;
  heating: string;
  energyRating: string;
  characteristics: string[];
  videos: string[];
  hasVirtualTour: boolean;
  advertiserKind: string | null;
}

/** Archivo de un anuncio (`PropertyMediaDto` del contrato). */
export interface PropertyMediaDto {
  id: string;
  kind: MediaKind;
  /** Imágenes y videos: URL pública absoluta. Documentos: ruta autenticada relativa a la base de la API. */
  url: string;
  fileName: string;
  mimeType: string;
  size: number;
  position: number;
}

/** Vista del anunciante: `AdvertiserPropertyDto` del contrato más estado de flujo. */
export interface AdvertiserPropertyDto {
  id: string;
  status: PropertyStatus;
  /** Motivo de administración si el anuncio está rechazado o suspendido. */
  rejectionReason: string | null;
  publicSlug: string | null;
  media: PropertyMediaDto[];
  createdAt: string;
  updatedAt: string;
  title: string;
  operation: ListingOperationCode;
  propertyType: PropertyTypeCode | null;
  salePrice: number | null;
  rentPrice: number | null;
  address: {
    street: string;
    postalCode: string;
    city: string;
    neighborhood: string;
    location: { latitude: number; longitude: number } | null;
  };
  area: number;
  lotArea: number | null;
  bedrooms: number;
  bathrooms: number;
  halfBathrooms: number;
  livingRooms: number;
  kitchens: number;
  parking: number;
  floor: number | null;
  yearBuilt: number | null;
  heating: string;
  energyRating: string;
  description: string;
  characteristics: string[];
  amenities: AmenityCode[];
  customAmenities: string[];
  contact: { useAccountContact: boolean; name: string; email: string; phone: string | null; whatsapp: string | null };
  // Adicionales:
  slug: string;
  availableTransitions: PropertyStatus[];
  editable: boolean;
  /** `full`: todo; `partial`: publicado o pausado, sin los campos que exigen revisión; `none`: nada. */
  editing: PropertyEditing;
  completion: { percentage: number; issues: SubmissionIssue[] };
  hasVirtualTour: boolean;
  featured: boolean;
  /** Fin del destacado comprado; null si no caduca o no está destacado. */
  featuredUntil: string | null;
  publishedAt: string | null;
  expiresAt: string | null;
}

/** Vista del anunciante (dashboard y asistente). Compatible con `LocalProperty` del frontend. */
export interface OwnerPropertyDto {
  id: string;
  slug: string;
  status: PropertyStatus;
  availableTransitions: PropertyStatus[];
  editable: boolean;
  /** `full`: todo; `partial`: publicado o pausado, sin los campos que exigen revisión; `none`: nada. */
  editing: PropertyEditing;
  completion: { percentage: number; issues: SubmissionIssue[] };
  title: string;
  operation: Operation;
  propertyType: string | null;
  price: number;
  salePrice: number | null;
  rentPrice: number | null;
  adminFee: number | null;
  city: string;
  neighborhood: string;
  address: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  whatsappPhone: string;
  useRegistrationContact: boolean;
  area: number | null;
  lotArea: number | null;
  bedrooms: number;
  bathrooms: number;
  halfBathrooms: number;
  livingRooms: number;
  kitchens: number;
  parking: number;
  floor: number | null;
  yearBuilt: number | null;
  heating: string;
  energyRating: string;
  description: string;
  characteristics: string[];
  amenities: string[];
  images: MediaDto[];
  videos: MediaDto[];
  documents: MediaDto[];
  hasVirtualTour: boolean;
  featured: boolean;
  /** Fin del destacado comprado; null si no caduca o no está destacado. */
  featuredUntil: string | null;
  badge: string | null;
  moderationNote: string | null;
  publishedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const round = (value: number | null, decimals = 3) =>
  value === null ? null : Math.round(value * 10 ** decimals) / 10 ** decimals;

@Injectable()
export class PropertyMapper {
  constructor(private readonly files: FilesService) {}

  toPublic(property: PropertyWithRelations): PublicPropertyDto {
    const urls = (kind: MediaKind) =>
      this.mediaOf(property, kind).map((media) => media.url).filter((url): url is string => url !== null);
    const latitude = round(property.latitude);
    const longitude = round(property.longitude);
    const operation = toPublicOperation(property.operation);
    const advertiser = property.owner.advertiser;
    return {
      id: property.id,
      slug: property.slug,
      title: property.title,
      operation,
      type: fromPropertyType(property.propertyType),
      price: operation === 'rent' ? property.rentPrice ?? 0 : primaryPrice(property),
      currency: 'CHF',
      serviceCharges: property.adminFee,
      city: property.city,
      neighborhood: property.neighborhood,
      location: latitude !== null && longitude !== null ? { latitude, longitude } : null,
      area: property.area ?? 0,
      lotArea: property.lotArea,
      bedrooms: property.bedrooms,
      bathrooms: property.bathrooms,
      parking: property.parking,
      yearBuilt: property.yearBuilt,
      floor: property.floor,
      images: urls(MediaKind.image),
      badge: property.badge,
      featured: property.featured,
      description: property.description,
      highlights: property.highlights,
      amenities: splitAmenities(property.amenities).amenities,
      surroundings: property.surroundings,
      contact: {
        name: property.contactName,
        role: advertiser?.companyName || '',
        email: property.contactEmail,
        phone: contactPhone(property),
        whatsapp: whatsappNumber(property.whatsappPhone),
      },
      publishedAt: property.publishedAt?.toISOString() ?? null,
      listingOperation: fromOperation(property.operation),
      salePrice: property.operation === Operation.arriendo ? null : property.salePrice,
      rentPrice: property.operation === Operation.venta ? null : property.rentPrice,
      halfBathrooms: property.halfBathrooms,
      heating: property.heating,
      energyRating: property.energyRating,
      characteristics: property.characteristics,
      videos: urls(MediaKind.video),
      hasVirtualTour: property.virtualTour !== null,
      advertiserKind: advertiser?.kind ?? null,
    };
  }

  /** Contrato del panel del anunciante (`AdvertiserPropertyDto`). */
  toAdvertiser(property: PropertyWithRelations): AdvertiserPropertyDto {
    const imageCount = property.media.filter((media) => media.kind === MediaKind.image).length;
    const issues = getSubmissionIssues(property, imageCount);
    const { amenities, customAmenities } = splitAmenities(property.amenities);
    const hasLocation = property.latitude !== null && property.longitude !== null;
    return {
      id: property.id,
      status: property.status,
      rejectionReason: property.status === 'rejected' || property.status === 'suspended' ? property.moderationNote : null,
      publicSlug: property.status === 'published' ? property.slug : null,
      media: property.media.map((media) => ({
        id: media.id,
        kind: media.kind,
        // Los documentos son privados: su `url` es la ruta autenticada, relativa a la base de la API.
        url: media.file
          ? this.files.urlFor(media.file) ?? advertiserMediaPath(property.id, media.id)
          : media.externalUrl ?? '',
        fileName: media.file?.originalName ?? media.externalUrl?.split('/').pop()?.split('?')[0] ?? '',
        mimeType: media.file?.mimeType ?? '',
        size: media.file?.size ?? 0,
        position: media.position,
      })),
      createdAt: property.createdAt.toISOString(),
      updatedAt: property.updatedAt.toISOString(),
      title: property.title,
      operation: fromOperation(property.operation),
      propertyType: fromPropertyType(property.propertyType),
      salePrice: property.salePrice,
      rentPrice: property.rentPrice,
      address: {
        street: property.address,
        postalCode: property.postalCode,
        city: property.city,
        neighborhood: property.neighborhood,
        location: hasLocation ? { latitude: property.latitude!, longitude: property.longitude! } : null,
      },
      area: property.area ?? 0,
      lotArea: property.lotArea,
      bedrooms: property.bedrooms,
      bathrooms: property.bathrooms,
      halfBathrooms: property.halfBathrooms,
      livingRooms: property.livingRooms,
      kitchens: property.kitchens,
      parking: property.parking,
      floor: property.floor,
      yearBuilt: property.yearBuilt,
      heating: property.heating,
      energyRating: property.energyRating,
      description: property.description,
      characteristics: property.characteristics,
      amenities,
      customAmenities,
      contact: {
        useAccountContact: property.useRegistrationContact,
        name: property.contactName,
        email: property.contactEmail,
        phone: contactPhone(property),
        whatsapp: property.whatsappPhone || null,
      },
      slug: property.slug,
      availableTransitions: PropertyStatusMachine.availableTransitions(property.status, 'owner', property.operation),
      editable: PropertyStatusMachine.isEditable(property.status),
      editing: PropertyStatusMachine.editing(property.status),
      completion: { percentage: getCompletionPercentage(issues), issues },
      hasVirtualTour: property.virtualTour !== null,
      featured: property.featured,
      featuredUntil: property.featuredUntil?.toISOString() ?? null,
      publishedAt: property.publishedAt?.toISOString() ?? null,
      expiresAt: property.expiresAt?.toISOString() ?? null,
    };
  }

  toOwner(property: PropertyWithRelations, actor: StatusActor = 'owner'): OwnerPropertyDto {
    const images = this.mediaOf(property, MediaKind.image);
    const issues = getSubmissionIssues(property, images.length);
    return {
      id: property.id,
      slug: property.slug,
      status: property.status,
      availableTransitions: PropertyStatusMachine.availableTransitions(property.status, actor, property.operation),
      editable: PropertyStatusMachine.isEditable(property.status),
      editing: PropertyStatusMachine.editing(property.status),
      completion: { percentage: getCompletionPercentage(issues), issues },
      title: property.title,
      operation: property.operation,
      propertyType: property.propertyType,
      price: primaryPrice(property),
      salePrice: property.salePrice,
      rentPrice: property.rentPrice,
      adminFee: property.adminFee,
      city: property.city,
      neighborhood: property.neighborhood,
      address: property.address,
      postalCode: property.postalCode,
      latitude: property.latitude,
      longitude: property.longitude,
      contactName: property.contactName,
      contactEmail: property.contactEmail,
      contactPhone: property.contactPhone,
      whatsappPhone: property.whatsappPhone,
      useRegistrationContact: property.useRegistrationContact,
      area: property.area,
      lotArea: property.lotArea,
      bedrooms: property.bedrooms,
      bathrooms: property.bathrooms,
      halfBathrooms: property.halfBathrooms,
      livingRooms: property.livingRooms,
      kitchens: property.kitchens,
      parking: property.parking,
      floor: property.floor,
      yearBuilt: property.yearBuilt,
      heating: property.heating,
      energyRating: property.energyRating,
      description: property.description,
      characteristics: property.characteristics,
      amenities: property.amenities,
      images,
      videos: this.mediaOf(property, MediaKind.video),
      documents: this.mediaOf(property, MediaKind.document),
      hasVirtualTour: property.virtualTour !== null,
      featured: property.featured,
      featuredUntil: property.featuredUntil?.toISOString() ?? null,
      badge: property.badge,
      moderationNote: property.moderationNote,
      publishedAt: property.publishedAt?.toISOString() ?? null,
      expiresAt: property.expiresAt?.toISOString() ?? null,
      createdAt: property.createdAt.toISOString(),
      updatedAt: property.updatedAt.toISOString(),
    };
  }

  private mediaOf(property: PropertyWithRelations, kind: MediaKind): MediaDto[] {
    return property.media
      .filter((media) => media.kind === kind)
      .map((media) => ({
        id: media.id,
        kind: media.kind,
        position: media.position,
        url: media.file ? this.files.urlFor(media.file) : media.externalUrl,
        originalName: media.file?.originalName ?? null,
        mimeType: media.file?.mimeType ?? null,
        size: media.file?.size ?? null,
      }));
  }
}

export function primaryPrice(property: { operation: Operation; salePrice: number | null; rentPrice: number | null }): number {
  if (property.operation === Operation.arriendo) return property.rentPrice ?? 0;
  return property.salePrice ?? property.rentPrice ?? 0;
}

/**
 * Con «usar datos de la cuenta», el teléfono de contacto es el de la cuenta (si lo tiene); si no, el propio
 * del anuncio. Nunca se modifica el teléfono de la cuenta desde el anuncio.
 */
function contactPhone(property: { useRegistrationContact: boolean; contactPhone: string; owner?: { phone?: string | null } | null }): string | null {
  if (property.useRegistrationContact && property.owner?.phone) return property.owner.phone;
  return property.contactPhone || null;
}
