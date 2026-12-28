import { Injectable } from '@nestjs/common';
import { whatsappNumber } from '../../common/utils/phone';
import { MediaKind, Operation, Prisma } from '../../generated/prisma/client';
import { FilesService } from '../storage/files.service';
import { PropertyStatusMachine, type StatusActor } from './domain/property-status.machine';
import { mediaLimit } from './domain/media-limits';
import { countOf } from './domain/property-type.rules';
import { getCompletionPercentage, getSubmissionIssues } from './domain/submission.policy';
import { fromOperation, fromPropertyType, splitAmenities, toPublicOperation } from './contract-codes';
import type { AdvertiserPropertyDto, MediaDto, OwnerPropertyDto, PublicPropertyDto } from './property.dto';
import { recordInclude, toFullProperty } from './property-record';

/** Ruta (relativa al prefijo de la API) para descargar un archivo privado del anuncio. */
export const advertiserMediaPath = (propertyId: string, mediaId: string) =>
  `/advertiser/properties/${propertyId}/media/${mediaId}/file`;

export const propertyInclude = {
  ...recordInclude,
  media: { include: { file: true }, orderBy: [{ kind: 'asc' }, { position: 'asc' }] },
  owner: { select: { phone: true, advertiser: { select: { kind: true, companyName: true, plan: { select: { videosPerListing: true } } } } } },
  virtualTour: { select: { id: true } },
} satisfies Prisma.PropertyInclude;

export type PropertyWithRelations = Prisma.PropertyGetPayload<{ include: typeof propertyInclude }>;

const round = (value: number | null, decimals = 3) =>
  value === null ? null : Math.round(value * 10 ** decimals) / 10 ** decimals;

@Injectable()
export class PropertyMapper {
  constructor(private readonly files: FilesService) {}

  toPublic(row: PropertyWithRelations): PublicPropertyDto {
    const property = toFullProperty(row);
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
      bedrooms: countOf('bedrooms', property.bedrooms, property.propertyType),
      bathrooms: countOf('bathrooms', property.bathrooms, property.propertyType),
      parking: countOf('parking', property.parking, property.propertyType),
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
      halfBathrooms: countOf('halfBathrooms', property.halfBathrooms, property.propertyType),
      heating: property.heating,
      energyRating: property.energyRating,
      characteristics: property.characteristics,
      videos: urls(MediaKind.video),
      videoItems: this.mediaOf(property, MediaKind.video).flatMap(({ url, title, description }) => (url === null ? [] : [{ url, title, description }])),
      hasVirtualTour: property.virtualTour !== null,
      advertiserKind: advertiser?.kind ?? null,
    };
  }

  /** Contrato del panel del anunciante (`AdvertiserPropertyDto`). */
  toAdvertiser(row: PropertyWithRelations): AdvertiserPropertyDto {
    const property = toFullProperty(row);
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
        title: media.title,
        description: media.description,
      })),
      limits: { videos: mediaLimit(MediaKind.video, property.owner.advertiser?.plan) },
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
      bedrooms: countOf('bedrooms', property.bedrooms, property.propertyType),
      bathrooms: countOf('bathrooms', property.bathrooms, property.propertyType),
      halfBathrooms: countOf('halfBathrooms', property.halfBathrooms, property.propertyType),
      livingRooms: countOf('livingRooms', property.livingRooms, property.propertyType),
      kitchens: countOf('kitchens', property.kitchens, property.propertyType),
      parking: countOf('parking', property.parking, property.propertyType),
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

  toOwner(row: PropertyWithRelations, actor: StatusActor = 'owner'): OwnerPropertyDto {
    const property = toFullProperty(row);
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
      bedrooms: countOf('bedrooms', property.bedrooms, property.propertyType),
      bathrooms: countOf('bathrooms', property.bathrooms, property.propertyType),
      halfBathrooms: countOf('halfBathrooms', property.halfBathrooms, property.propertyType),
      livingRooms: countOf('livingRooms', property.livingRooms, property.propertyType),
      kitchens: countOf('kitchens', property.kitchens, property.propertyType),
      parking: countOf('parking', property.parking, property.propertyType),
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

  private mediaOf(property: Pick<PropertyWithRelations, 'media'>, kind: MediaKind): MediaDto[] {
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
        title: media.title,
        description: media.description,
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
