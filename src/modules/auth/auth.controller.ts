import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiAcceptedResponse, ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiCreatedResponse, ApiForbiddenResponse,
  ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { TrustedOriginGuard } from '../../common/guards/trusted-origin.guard';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { getRequestMeta } from '../../common/utils/request-meta';
import { UsersService } from '../users/users.service';
import { UserDto } from '../users/user.mapper';
import { ChangePasswordDto } from '../users/dto/users.dto';
import { AuthResponseDto, ForgotPasswordDto, LoginDto, RegisterDto, ResetPasswordDto } from './dto/auth.dto';
import { GoogleAuthDto } from './dto/google.dto';
import { VerifyEmailDto } from './dto/email.dto';
import { EmailVerificationService } from './email-verification.service';
import { AuthService, type AuthSession } from './auth.service';
import { GoogleAuthService } from './google-auth.service';
import { PasswordResetService } from './password-reset.service';
import { clearSessionCookies, REFRESH_COOKIE, setSessionCookies } from './refresh-cookie';

/** Límite estricto contra fuerza bruta: 10 intentos por minuto y por IP. */
const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
    private readonly passwordReset: PasswordResetService,
    private readonly emails: EmailVerificationService,
    private readonly google: GoogleAuthService,
  ) {}

  @Public()
  @Throttle(AUTH_THROTTLE)
  @UseGuards(TrustedOriginGuard)
  @Post('register')
  @ApiOkResponse({ type: AuthResponseDto, description: 'Además fija la cookie HttpOnly de refresco.' })
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponseDto> {
    return this.respond(await this.auth.register(dto, getRequestMeta(req)), res);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @UseGuards(TrustedOriginGuard)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: AuthResponseDto })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponseDto> {
    return this.respond(await this.auth.login(dto, getRequestMeta(req)), res);
  }

  /** 200 si la cuenta ya existía; 201 si se acaba de crear. */
  @Public()
  @Throttle(AUTH_THROTTLE)
  @UseGuards(TrustedOriginGuard)
  @Post('google')
  @ApiOperation({ summary: 'Inicia sesión o crea la cuenta con el ID token de Google.' })
  @ApiOkResponse({ type: AuthResponseDto, description: 'Sesión iniciada. También fija la cookie HttpOnly de refresco.' })
  @ApiCreatedResponse({ type: AuthResponseDto, description: 'Cuenta creada, con el correo confirmado y sin contraseña.' })
  @ApiUnauthorizedResponse({ description: '`google_token_invalid` o `google_email_unverified` (en `details.reason`).' })
  @ApiForbiddenResponse({ description: '`google_admin_not_allowed` o `account_blocked` (en `details.reason`).' })
  @ApiConflictResponse({ description: '`google_signup_required` con `email`, `name` y `picture`, o `google_account_mismatch`.' })
  @ApiServiceUnavailableResponse({ description: '`google_unavailable` (en `details.reason`): sin configurar o Google no responde.' })
  async signInWithGoogle(@Body() dto: GoogleAuthDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponseDto> {
    const { session, created } = await this.google.authenticate(dto, getRequestMeta(req));
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return this.respond(session, res);
  }

  /** Usa la cookie `nido_refresh`; el cliente llama aquí cuando el access token caduca. */
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseGuards(TrustedOriginGuard)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiOkResponse({ type: AuthResponseDto })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponseDto> {
    try {
      return this.respond(await this.auth.refresh(this.readCookie(req), getRequestMeta(req)), res);
    } catch (error) {
      clearSessionCookies(res);
      throw error;
    }
  }

  @Public()
  @UseGuards(TrustedOriginGuard)
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(REFRESH_COOKIE)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(this.readCookie(req));
    clearSessionCookies(res);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOkResponse({ type: UserDto })
  me(@CurrentUser() user: AuthenticatedUser): Promise<UserDto> {
    return this.users.getMe(user.id);
  }

  /** Tras cambiar la contraseña el cliente debe iniciar sesión de nuevo. */
  @Post('password')
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Cambia la contraseña con la actual, o elige la primera confirmando con Google.' })
  @ApiUnauthorizedResponse({ description: '`invalid_credentials`, `google_token_invalid` o `google_wrong_account` (en `details.reason`).' })
  @ApiConflictResponse({ description: '`password_already_set`: con contraseña no vale `googleCredential`.' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.changePassword(user.id, { password: dto.currentPassword, googleCredential: dto.googleCredential }, dto.newPassword);
    clearSessionCookies(res);
  }

  /** Siempre 202: no revela si el correo tiene cuenta. El enlace llega por correo (en desarrollo, al log). */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password/forgot')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Solicita un enlace para restablecer la contraseña.' })
  @ApiAcceptedResponse({ description: 'Solicitud aceptada (se responde igual exista o no la cuenta).' })
  @ApiTooManyRequestsResponse({ description: 'Más de 5 solicitudes por minuto desde la misma IP.' })
  forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request): void {
    this.passwordReset.requestReset(dto.email, getRequestMeta(req));
  }

  /** Cambia la contraseña con el token del enlace y cierra todas las sesiones de la cuenta. */
  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('password/reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Restablece la contraseña con el token del enlace.' })
  @ApiNoContentResponse({ description: 'Contraseña cambiada; el usuario debe iniciar sesión de nuevo.' })
  @ApiBadRequestResponse({ description: '`invalid_reset_token` si el enlace no existe, caducó o ya se usó; `validation_error` si los datos no son válidos.' })
  async resetPassword(@Body() dto: ResetPasswordDto, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.passwordReset.reset(dto.token, dto.newPassword);
    clearSessionCookies(res);
  }

  /** Pública: el enlace puede abrirse en un dispositivo sin sesión. */
  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('email/verify')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Confirma el correo con el token del enlace. Repetirlo no es un error.' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: '`invalid_verification_token` si el enlace no es válido o caducó.' })
  verifyEmail(@Body() dto: VerifyEmailDto): Promise<void> {
    return this.emails.verify(dto.token);
  }

  private respond(session: AuthSession, res: Response): AuthResponseDto {
    setSessionCookies(res, session.refresh.token, session.refresh.expiresAt, session.body.user.role);
    res.setHeader('Cache-Control', 'no-store');
    return session.body;
  }

  private readCookie(req: Request): string | undefined {
    const value: unknown = req.cookies?.[REFRESH_COOKIE];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }
}
