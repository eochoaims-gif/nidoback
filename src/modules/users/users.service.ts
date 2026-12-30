import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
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
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        name: dto.name,
        region: dto.region,
        language: dto.language ? fromApiLocale(dto.language) : undefined,
        // undefined = no cambia; null (o "") = lo elimina.
        phone: dto.phone,
      },
      include: userInclude,
    });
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
