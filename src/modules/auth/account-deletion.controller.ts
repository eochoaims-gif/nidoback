import { Body, Controller, HttpCode, HttpStatus, Post, Res, UseGuards } from '@nestjs/common';
import {
  ApiAcceptedResponse, ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { TrustedOriginGuard } from '../../common/guards/trusted-origin.guard';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { AccountDeletionService } from './account-deletion.service';
import { DeletionTargetDto, DeletionTokenDto } from './dto/account.dto';
import { clearSessionCookies } from './refresh-cookie';

const INVALID_LINK = '`invalid_deletion_token`: no existe, caducó, ya se usó o la cuenta cerró sus sesiones después de pedirlo.';

/** Eliminar la cuenta con un enlace enviado a su correo. */
@ApiTags('users')
@Controller('users')
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Post('me/deletion-request')
  @ApiBearerAuth()
  @UseGuards(TrustedOriginGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Envía a la cuenta un enlace para eliminarla (`{web}/{idioma}/eliminar-cuenta#token=…`). Caduca en 60 minutos y anula el anterior.' })
  @ApiAcceptedResponse({ description: 'Correo en camino.' })
  @ApiConflictResponse({ description: '`email_disabled`: no hay proveedor de correo configurado.' })
  @ApiForbiddenResponse({ description: '`details.reason = admin_account`.' })
  @ApiTooManyRequestsResponse({ description: '`details.reason = email_recently_sent`: uno por minuto y cinco al día.' })
  request(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.deletion.request(user.id);
  }

  @Public()
  @Post('deletion/check')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Qué cuenta eliminaría el enlace. No lo gasta ni borra nada.' })
  @ApiOkResponse({ type: DeletionTargetDto })
  @ApiBadRequestResponse({ description: INVALID_LINK })
  check(@Body() dto: DeletionTokenDto, @Res({ passthrough: true }) res: Response): Promise<DeletionTargetDto> {
    // Devuelve un correo: sustituye al `no-cache` que CacheControlInterceptor pone en las rutas públicas.
    res.setHeader('Cache-Control', 'no-store');
    return this.deletion.check(dto.token);
  }

  @Public()
  @Post('deletion/confirm')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Elimina la cuenta y todos sus datos con el token del enlace. No pide sesión.' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: INVALID_LINK })
  @ApiForbiddenResponse({ description: '`details.reason = admin_account`.' })
  async confirm(@Body() dto: DeletionTokenDto, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.deletion.confirm(dto.token);
    clearSessionCookies(res);
  }
}
