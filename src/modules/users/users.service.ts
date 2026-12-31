import { Injectable, NotFoundException } from '@nestjs/common';
import { DomainEvents, PropertySensitiveEditEvent } from '../../common/events/domain-events';
import { PrismaService } from '../../prisma/prisma.service';
import { OutboxService } from '../outbox/outbox.service';
import { markAccountPhoneChange } from '../properties/domain/sensitive-changes';
import { FilesService } from '../storage/files.service';
import { AvatarService } from './avatar.service';
import type { UpdateMeDto } from './dto/users.dto';
import { fromApiLocale, toUserDto, userInclude, type UserDto, type UserWithAvatar } from './user.mapper';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly avatars: AvatarService,
    private readonly outbox: OutboxService,
  ) {}

  toDto(user: UserWithAvatar): UserDto {
    return toUserDto(user, user.avatar && this.files.urlFor(user.avatar));
  }

  async getMe(userId: string): Promise<UserDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: userInclude });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'Usuario no encontrado.' });
    return this.toDto(user);
  }

  async updateMe(userId: string, dto: UpdateMeDto): Promise<UserDto> {
    const data = {
      name: dto.name,
      region: dto.region,
      language: dto.language ? fromApiLocale(dto.language) : undefined,
      // undefined = no cambia; null (o "") = lo elimina.
      phone: dto.phone,
    };
    if (dto.phone === undefined) return this.toDto(await this.prisma.user.update({ where: { id: userId }, data, include: userInclude }));

    // El teléfono de la cuenta puede ser el que publican sus anuncios: administración debe poder comprobarlo.
    const { user, marked } = await this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { phone: true } });
      const updated = await tx.user.update({ where: { id: userId }, data, include: userInclude });
      const listings = await markAccountPhoneChange(tx, userId, before.phone, updated.phone);
      // Un solo aviso aunque afecte a cientos de anuncios: todos quedan en la cola.
      if (listings.length) {
        await this.outbox.enqueue(tx, DomainEvents.PropertySensitiveEdit, new PropertySensitiveEditEvent(listings[0].id, listings[0].title));
      }
      return { user: updated, marked: listings.length };
    });
    if (marked) this.outbox.dispatch();
    return this.toDto(user);
  }

  async setAvatar(userId: string, file: Express.Multer.File | undefined): Promise<UserDto> {
    await this.avatars.set(userId, file);
    return this.getMe(userId);
  }

  async removeAvatar(userId: string): Promise<UserDto> {
    await this.avatars.remove(userId);
    return this.getMe(userId);
  }
}
