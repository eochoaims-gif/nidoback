import { ForbiddenException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { OrderStatus, ServiceKind, VerificationStatus, type Plan } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { QUOTA_STATUSES } from './domain/property-status.machine';

export interface ListingQuota {
  plan: Pick<Plan, 'id' | 'maxActiveListings' | 'durationDays' | 'mode' | 'active'> | null;
  /** Anuncios activos permitidos: los del plan más las plazas adicionales vigentes. */
  limit: number;
  used: number;
  remaining: number;
}

/** Reglas de negocio para poder publicar: verificación aprobada, plan elegido y cupo disponible. */
@Injectable()
export class AdvertiserEligibilityService {
  constructor(private readonly prisma: PrismaService) {}

  async quota(userId: string): Promise<ListingQuota> {
    const now = new Date();
    const [profile, used, extra] = await Promise.all([
      this.prisma.advertiserProfile.findUnique({
        where: { userId },
        select: { plan: { select: { id: true, maxActiveListings: true, durationDays: true, mode: true, active: true } } },
      }),
      this.prisma.property.count({ where: { ownerId: userId, status: { in: [...QUOTA_STATUSES] } } }),
      this.prisma.order.count({
        where: { userId, kind: ServiceKind.extra_listing, status: OrderStatus.paid, effectStartsAt: { lte: now }, effectEndsAt: { gt: now } },
      }),
    ]);
    const plan = profile?.plan ?? null;
    const limit = plan ? plan.maxActiveListings + extra : 0;
    return { plan, limit, used, remaining: Math.max(limit - used, 0) };
  }

  async assertNotSuspended(userId: string): Promise<void> {
    const profile = await this.prisma.advertiserProfile.findUnique({ where: { userId }, select: { verificationStatus: true } });
    if (profile?.verificationStatus === VerificationStatus.suspended) {
      throw new ForbiddenException({ code: 'VERIFICATION_REQUIRED', message: 'Su cuenta de anunciante está suspendida.' });
    }
  }

  /** Lanza un error con código estable si el anunciante no puede enviar otro anuncio a revisión. */
  async assertCanSubmit(userId: string): Promise<void> {
    const profile = await this.prisma.advertiserProfile.findUnique({
      where: { userId },
      select: { verificationStatus: true, plan: { select: { active: true } } },
    });
    if (profile?.verificationStatus !== VerificationStatus.approved) {
      throw new ForbiddenException({ code: 'VERIFICATION_REQUIRED', message: 'Su cuenta de anunciante debe estar verificada.' });
    }
    if (!profile.plan?.active) {
      throw new UnprocessableEntityException({ code: 'PLAN_REQUIRED', message: 'Seleccione un plan activo para publicar.' });
    }
    const { remaining } = await this.quota(userId);
    if (remaining <= 0) {
      throw new UnprocessableEntityException({ code: 'PLAN_LIMIT_REACHED', message: 'Ha alcanzado el máximo de anuncios activos de su plan.' });
    }
  }
}
