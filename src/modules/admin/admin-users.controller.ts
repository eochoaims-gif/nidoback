import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '../../generated/prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { Paginated } from '../../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { AdminUsersService } from './admin-users.service';
import { AdminUserActionDto, AdminUserDto, AdminUserStatsDto, AdminUsersQueryDto } from './dto/admin-users.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  @ApiOperation({ summary: 'Listado de cuentas (q busca en nombre y correo; status=active|blocked).' })
  list(@Query() query: AdminUsersQueryDto): Promise<Paginated<AdminUserDto>> {
    return this.users.list(query);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Recuento de cuentas por rol y estado.' })
  @ApiOkResponse({ type: AdminUserStatsDto })
  stats(): Promise<AdminUserStatsDto> {
    return this.users.stats();
  }

  @Post(':id/block')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bloquea la cuenta: cierra sus sesiones y suspende sus anuncios publicados. 403 admin_account.' })
  @ApiOkResponse({ type: AdminUserDto })
  block(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminUserActionDto): Promise<AdminUserDto> {
    return this.users.block(admin.id, id, dto.reason);
  }

  @Post(':id/unblock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Desbloquea la cuenta (los anuncios siguen suspendidos). 403 admin_account.' })
  @ApiOkResponse({ type: AdminUserDto })
  unblock(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminUserActionDto): Promise<AdminUserDto> {
    return this.users.unblock(admin.id, id, dto.reason);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Elimina la cuenta y todos sus datos y archivos. 403 admin_account.' })
  remove(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminUserActionDto): Promise<void> {
    return this.users.remove(admin.id, id, dto.reason);
  }
}
