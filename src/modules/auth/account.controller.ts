import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TrustedOriginGuard } from '../../common/guards/trusted-origin.guard';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { AccountService } from './account.service';
import { DeleteAccountDto } from './dto/account.dto';
import { clearSessionCookies } from './refresh-cookie';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users/me')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get('export')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Exporta en JSON todos los datos de la cuenta (derecho de acceso). Sin secretos.' })
  @ApiOkResponse({ description: 'Documento JSON descargable (`nido-datos-AAAA-MM-DD.json`).' })
  async export(@CurrentUser() user: AuthenticatedUser, @Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    res.setHeader('Content-Disposition', `attachment; filename="nido-datos-${new Date().toISOString().slice(0, 10)}.json"`);
    return this.account.export(user.id);
  }

  @Delete()
  @UseGuards(TrustedOriginGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Elimina la cuenta y todos sus datos y archivos. Pide la contraseña o una confirmación con Google. 403 admin_account para administradores.',
  })
  @ApiNoContentResponse()
  async delete(@CurrentUser() user: AuthenticatedUser, @Body() dto: DeleteAccountDto, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.account.delete(user.id, dto);
    clearSessionCookies(res);
  }
}
