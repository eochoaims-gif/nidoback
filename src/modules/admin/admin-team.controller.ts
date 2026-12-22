import { Body, Controller, Delete, Header, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '../../generated/prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { AdminTeamService } from './admin-team.service';
import { AdminInvitationDto, ConfirmWithPasswordDto, InviteAdminDto, RevokeAdminDto } from './dto/admin-team.dto';

/** Altas y bajas de administradores. El listado es `GET /admin/users?role=ADMIN`. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Throttle({ default: { limit: 10, ttl: 60_000 } })
@Controller('admin/admins')
export class AdminTeamController {
  constructor(private readonly team: AdminTeamService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Crea un administrador y devuelve su enlace de invitación (24 h, un solo uso). 409 email_taken.' })
  @ApiCreatedResponse({ type: AdminInvitationDto })
  invite(@CurrentUser() admin: AuthenticatedUser, @Body() dto: InviteAdminDto): Promise<AdminInvitationDto> {
    return this.team.invite(admin.id, dto);
  }

  @Post(':id/invitation')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Nuevo enlace para una invitación sin aceptar; anula el anterior. 409 invitation_already_accepted.' })
  @ApiOkResponse({ type: AdminInvitationDto })
  renew(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmWithPasswordDto): Promise<AdminInvitationDto> {
    return this.team.renewInvitation(admin.id, id, dto.password);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Retira el acceso de administración (la cuenta pasa a usuario). 403 own_account.' })
  revoke(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RevokeAdminDto): Promise<void> {
    return this.team.revoke(admin.id, id, dto);
  }
}
