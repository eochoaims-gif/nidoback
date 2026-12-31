import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Role } from '../../generated/prisma/client';
import { SecurityEvents } from '../../common/security/security-events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { recordInclude, toFullProperty } from '../properties/property-record';
import { FilesService } from '../storage/files.service';
import { avatarFolder, propertyFolder } from '../storage/upload-policies';
import { IdentityConfirmation, type IdentityProof } from './identity-confirmation.service';

/** Versión del formato de exportación (cambiar si cambia la estructura). */
export const EXPORT_FORMAT_VERSION = 1;

/**
 * Derechos del titular de los datos (nLPD suiza / RGPD): acceso (exportación) y supresión de la cuenta.
 * La exportación nunca incluye secretos (hash de contraseña, hashes de tokens, contadores de seguridad).
 */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly identity: IdentityConfirmation,
    private readonly security: SecurityEvents,
  ) {}

  async export(userId: string): Promise<Record<string, unknown>> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, name: true, role: true, intent: true, region: true, language: true, phone: true, googleSub: true, emailVerifiedAt: true, emailOptOut: true, createdAt: true, updatedAt: true },
    });
    const [advertiser, properties, favorites, notifications, sessions, files, termsAcceptances, propertyReports, orders, emails] = await Promise.all([
      this.prisma.advertiserProfile.findUnique({
        where: { userId },
        include: {
          plan: { select: { id: true, priceCHF: true, mode: true, maxActiveListings: true } },
          documents: { select: { kind: true, createdAt: true, file: { select: { originalName: true, mimeType: true, size: true, createdAt: true } } } },
          history: { select: { status: true, note: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        },
      }),
      this.prisma.property.findMany({
        where: { ownerId: userId },
        include: { media: { include: { file: true }, orderBy: [{ kind: 'asc' }, { position: 'asc' }] }, virtualTour: true, ...recordInclude },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.favorite.findMany({ where: { userId }, include: { property: { select: { id: true, title: true, slug: true } } } }),
      this.prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.refreshToken.findMany({
        where: { userId },
        select: { createdAt: true, expiresAt: true, revokedAt: true, userAgent: true, ip: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.storedFile.findMany({
        where: { ownerId: userId },
        select: { originalName: true, mimeType: true, size: true, visibility: true, createdAt: true, storageKey: true },
      }),
      this.prisma.termsAcceptance.findMany({ where: { userId }, select: { version: true, acceptedAt: true }, orderBy: { acceptedAt: 'asc' } }),
      this.prisma.propertyReport.findMany({
        where: { reporterId: userId },
        select: { reason: true, details: true, createdAt: true, case: { select: { propertyTitle: true, status: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.order.findMany({
        where: { userId },
        select: {
          number: true, serviceId: true, serviceContent: true, amountCHF: true, durationDays: true, propertyTitle: true, status: true,
          createdAt: true, paidAt: true, refundedAt: true, effectStartsAt: true, effectEndsAt: true,
        },
        orderBy: { number: 'asc' },
      }),
      this.prisma.emailJob.findMany({ where: { userId }, select: { kind: true, status: true, createdAt: true, sentAt: true }, orderBy: { createdAt: 'asc' } }),
    ]);

    this.security.record('account_data_exported', { userId });
    return {
      format: 'nido-account-export',
      version: EXPORT_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      user,
      termsAcceptances,
      advertiser: advertiser && { ...advertiser, id: undefined, userId: undefined, planId: undefined },
      properties: properties.map(toFullProperty).map(({ media, ...property }) => ({
        ...property,
        // Control interno contra el fraude: no se revela qué cambios lo activan.
        approvedSalePrice: undefined, approvedRentPrice: undefined, pendingCheckSince: undefined, pendingCheckReasons: undefined, editedSinceSuspension: undefined,
        media: media.map(({ file, ...item }) => ({
          ...item,
          fileId: undefined,
          file: file && { originalName: file.originalName, mimeType: file.mimeType, size: file.size, url: this.files.urlFor(file) },
        })),
      })),
      favorites: favorites.map((favorite) => ({ createdAt: favorite.createdAt, property: favorite.property })),
      notifications,
      propertyReports,
      orders,
      emails,
      sessions,
      // Los documentos privados no se incluyen como enlace: se descargan con la sesión desde la API.
      files: files.map(({ storageKey, ...file }) => ({ ...file, url: file.visibility === 'public' ? this.files.urlFor({ storageKey, visibility: file.visibility }) : null })),
    };
  }

  /**
   * Elimina la cuenta y todos sus datos (anuncios, fotos, documentos, favoritos, notificaciones, sesiones).
   * Pide la contraseña actual o, si está vinculada, una confirmación con Google. Un administrador no puede borrarse a sí mismo desde la API (evita dejar
   * la plataforma sin administración): debe hacerlo otro administrador o el soporte técnico.
   */
  async delete(userId: string, proof: IdentityProof): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    await this.identity.confirm(user, proof, 'La contraseña no es correcta.').catch((error: unknown) => {
      this.security.record('account_deletion_failed', { userId });
      throw error;
    });
    if (user.role === Role.ADMIN) {
      throw new ForbiddenException({ code: 'ADMIN_ACCOUNT', message: 'Una cuenta de administrador no puede eliminarse desde aquí.' });
    }
    await this.erase(userId);
    this.security.record('account_deleted', { userId });
  }

  /** El enlace enviado a su correo ya demostró que es el titular (`AccountDeletionService`). */
  async deleteByEmailLink(userId: string): Promise<void> {
    await this.erase(userId);
    this.security.record('account_deleted', { userId, detail: 'email_link' });
  }

  /** Borrado por un administrador (sin contraseña del usuario). Nunca de otra cuenta de administrador. */
  async deleteByAdmin(adminId: string, userId: string, reason: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'Usuario no encontrado.' });
    if (user.role === Role.ADMIN) {
      throw new ForbiddenException({ code: 'ADMIN_ACCOUNT', message: 'Una cuenta de administrador no puede eliminarse desde aquí.' });
    }
    await this.erase(userId);
    this.security.record('account_deleted_by_admin', { userId, actorId: adminId, detail: `reason=${reason}` });
  }

  private async erase(userId: string): Promise<void> {
    const files = await this.prisma.storedFile.findMany({ where: { ownerId: userId }, select: { storageKey: true, visibility: true } });
    const properties = await this.prisma.property.findMany({ where: { ownerId: userId }, select: { id: true } });
    // Todo lo demás se borra en cascada (ver relaciones `onDelete: Cascade` del esquema). Los pedidos se conservan
    // sin la cuenta, como justificante contable.
    await this.prisma.user.delete({ where: { id: userId } });
    await this.files.purgeStorage(files, [avatarFolder(userId), ...properties.map(({ id }) => propertyFolder(id))]);
  }
}
