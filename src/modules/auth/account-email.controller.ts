import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { type EmailSettingsDto, UpdateEmailPreferencesDto } from './dto/email.dto';
import { EmailVerificationService } from './email-verification.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users/me/email')
export class AccountEmailController {
  constructor(private readonly emails: EmailVerificationService) {}

  @Get()
  @ApiOperation({ summary: 'Estado del correo de la cuenta y qué avisos recibe.' })
  settings(@CurrentUser() user: AuthenticatedUser): Promise<EmailSettingsDto> {
    return this.emails.settings(user.id);
  }

  @Patch('preferences')
  @ApiOperation({ summary: 'Elige qué avisos recibir por correo.' })
  update(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateEmailPreferencesDto): Promise<EmailSettingsDto> {
    return this.emails.updatePreferences(user.id, dto);
  }

  @Post('verification')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Reenvía el enlace de verificación. 409 email_already_verified o email_disabled; 429 (reason email_recently_sent).' })
  resend(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.emails.resend(user.id);
  }
}
