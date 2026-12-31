import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { Prisma, VirtualTour } from '../../../generated/prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { UpsertVirtualTourDto } from './dto/virtual-tour.dto';
import { PUBLIC_PROPERTY_WHERE } from '../contract-codes';

export interface VirtualTourDto {
  id: string;
  propertyId: string;
  title: string;
  startSceneId: string;
  floors: unknown;
  scenes: unknown;
  updatedAt: string;
}

@Injectable()
export class VirtualToursService {
  constructor(private readonly prisma: PrismaService) {}

  async findPublic(slug: string): Promise<VirtualTourDto> {
    const property = await this.prisma.property.findFirst({
      where: { OR: [{ slug }, { id: slug }], ...PUBLIC_PROPERTY_WHERE },
      select: { virtualTour: true },
    });
    if (!property?.virtualTour) throw new NotFoundException({ code: 'TOUR_NOT_FOUND', message: 'Recorrido no disponible.' });
    return toDto(property.virtualTour);
  }

  async findForProperty(propertyId: string): Promise<VirtualTourDto | null> {
    const tour = await this.prisma.virtualTour.findUnique({ where: { propertyId } });
    return tour ? toDto(tour) : null;
  }

  async upsert(propertyId: string, dto: UpsertVirtualTourDto): Promise<VirtualTourDto> {
    assertConsistent(dto);
    const data = { title: dto.title, startSceneId: dto.startSceneId, floors: toJson(dto.floors), scenes: toJson(dto.scenes) };
    return this.prisma.$transaction(async (tx) => {
      const previous = await tx.virtualTour.findUnique({ where: { propertyId }, select: { title: true, startSceneId: true, floors: true, scenes: true } });
      const tour = await tx.virtualTour.upsert({ where: { propertyId }, create: { propertyId, ...data }, update: data });
      if (!isDeepStrictEqual(previous, data)) await markEditedAfterRejection(tx, propertyId);
      return toDto(tour);
    });
  }

  async remove(propertyId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.virtualTour.deleteMany({ where: { propertyId } });
      if (count) await markEditedAfterRejection(tx, propertyId);
    });
  }
}

/** Corregir solo el recorrido también es un cambio: si no, un anuncio rechazado por él no podría reenviarse. */
async function markEditedAfterRejection(tx: Prisma.TransactionClient, propertyId: string): Promise<void> {
  await tx.property.updateMany({ where: { id: propertyId, editedSinceRejection: false }, data: { editedSinceRejection: true } });
}

/** Integridad referencial del grafo de escenas (lo que el visor necesita para no fallar). */
function assertConsistent(dto: UpsertVirtualTourDto): void {
  const floorIds = new Set(dto.floors.map((floor) => floor.id));
  const sceneIds = new Set(dto.scenes.map((scene) => scene.id));
  const errors: string[] = [];
  if (floorIds.size !== dto.floors.length) errors.push('DUPLICATE_FLOOR_ID');
  if (sceneIds.size !== dto.scenes.length) errors.push('DUPLICATE_SCENE_ID');
  if (!sceneIds.has(dto.startSceneId)) errors.push('UNKNOWN_START_SCENE');
  for (const scene of dto.scenes) {
    if (!floorIds.has(scene.floorId)) errors.push(`UNKNOWN_FLOOR:${scene.id}`);
    for (const connection of scene.connections) {
      if (!sceneIds.has(connection.targetSceneId) || connection.targetSceneId === scene.id) {
        errors.push(`INVALID_CONNECTION:${scene.id}->${connection.targetSceneId}`);
      }
    }
  }
  if (errors.length) throw new BadRequestException({ code: 'INVALID_TOUR', message: 'Recorrido inconsistente.', errors });
}

function toJson<T>(value: T): object {
  return JSON.parse(JSON.stringify(value)) as object;
}

function toDto(tour: VirtualTour): VirtualTourDto {
  return {
    id: tour.id,
    propertyId: tour.propertyId,
    title: tour.title,
    startSceneId: tour.startSceneId,
    floors: tour.floors,
    scenes: tour.scenes,
    updatedAt: tour.updatedAt.toISOString(),
  };
}
