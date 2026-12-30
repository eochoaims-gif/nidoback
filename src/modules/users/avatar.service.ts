import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FilesService } from '../storage/files.service';
import { avatarPolicy } from '../storage/upload-policies';
import { downloadGooglePicture } from './google-picture';

/** Nombre que se guarda: el del navegador no se usa (puede llevar datos personales). */
const AVATAR_NAME = 'foto-de-perfil';

/** Foto de perfil: una por cuenta. Al cambiarla o quitarla se borra el archivo anterior. */
@Injectable()
export class AvatarService {
  private readonly logger = new Logger(AvatarService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  async set(userId: string, file: Express.Multer.File | undefined): Promise<void> {
    const stored = await this.files.store(userId, file && { ...file, originalname: AVATAR_NAME }, avatarPolicy(userId));
    try {
      await this.replace(userId, stored.id);
    } catch (error) {
      await this.files.remove(stored);
      throw error;
    }
  }

  async remove(userId: string): Promise<void> {
    await this.replace(userId, null);
  }

  /** Guarda la foto de Google de una cuenta sin foto. Nunca falla: la cuenta sigue adelante sin ella. */
  async importFromGoogle(userId: string, picture: string | null): Promise<void> {
    if (!picture) return;
    try {
      const image = await downloadGooglePicture(picture);
      if (image) await this.set(userId, { buffer: image.data, mimetype: image.mimeType, size: image.data.length } as Express.Multer.File);
    } catch (error) {
      this.logger.warn(`No se pudo importar la foto de Google de ${userId}: ${error instanceof Error ? error.name : 'error'}`);
    }
  }

  private async replace(userId: string, fileId: string | null): Promise<void> {
    const previous = await this.prisma.$transaction(async (tx) => {
      // Bloquea la cuenta: con dos cambios a la vez, cada uno borra la foto que sustituye y no queda ninguna suelta.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const current = await tx.storedFile.findUnique({ where: { avatarOfId: userId } });
      if (current) await tx.storedFile.update({ where: { id: current.id }, data: { avatarOfId: null } });
      if (fileId) await tx.storedFile.update({ where: { id: fileId }, data: { avatarOfId: userId } });
      return current;
    });
    if (previous) await this.files.remove(previous);
  }
}
