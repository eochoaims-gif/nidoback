import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, type JwtSignOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import type { EnvironmentVariables } from '../../config/env.validation';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AccountEmailController } from './account-email.controller';
import { EmailVerificationService } from './email-verification.service';
import { AccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { GoogleAuthService } from './google-auth.service';
import { GoogleTokenVerifier } from './google-token.verifier';
import { IdentityConfirmation } from './identity-confirmation.service';
import { PasswordHasher } from './password-hasher.service';
import { PasswordResetService } from './password-reset.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TokenService } from './token.service';

@Module({
  imports: [
    PassportModule,
    UsersModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
        signOptions: {
          algorithm: 'HS256',
          expiresIn: config.get('JWT_ACCESS_TTL', { infer: true }) as JwtSignOptions['expiresIn'],
          issuer: config.get('JWT_ISSUER', { infer: true }),
          audience: config.get('JWT_AUDIENCE', { infer: true }),
        },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController, AccountController, AccountEmailController, AccountDeletionController],
  providers: [AuthService, AccountService, AccountDeletionService, TokenService, PasswordHasher, PasswordResetService, EmailVerificationService, GoogleTokenVerifier, GoogleAuthService, IdentityConfirmation, JwtStrategy],
  exports: [TokenService, PasswordHasher, PasswordResetService, AccountService],
})
export class AuthModule {}
