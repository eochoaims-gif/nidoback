import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiPayloadTooLargeResponse, ApiTags, ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { UploadPolicies } from '../storage/upload-policies';
import { UpdateMeDto } from './dto/users.dto';
import { UserDto } from './user.mapper';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users/me')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOkResponse({ type: UserDto })
  getMe(@CurrentUser() user: AuthenticatedUser): Promise<UserDto> {
    return this.users.getMe(user.id);
  }

  @Patch()
  @ApiOkResponse({ type: UserDto })
  updateMe(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateMeDto): Promise<UserDto> {
    return this.users.updateMe(user.id, dto);
  }

  @Post('avatar')
  @Throttle({ default: { limit: 20, ttl: 60 * 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sube o cambia la foto de perfil (JPEG, PNG o WebP, 5 MB). Se guarda en WebP 512 × 512 sin metadatos.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @ApiOkResponse({ type: UserDto })
  @ApiBadRequestResponse({ description: '`file_required`.' })
  @ApiPayloadTooLargeResponse({ description: 'Más de 5 MB o demasiados píxeles.' })
  @ApiUnsupportedMediaTypeResponse({ description: '`file_type_not_allowed`: otro formato, o el contenido no corresponde al tipo.' })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: UploadPolicies.avatar.maxBytes, files: 1 } }))
  setAvatar(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file: Express.Multer.File | undefined): Promise<UserDto> {
    return this.users.setAvatar(user.id, file);
  }

  /** También responde 200 si no había foto. */
  @Delete('avatar')
  @ApiOkResponse({ type: UserDto })
  removeAvatar(@CurrentUser() user: AuthenticatedUser): Promise<UserDto> {
    return this.users.removeAvatar(user.id);
  }
}
