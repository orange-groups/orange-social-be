import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { DatabaseModule } from '../../database/database.module';
import { MailModule } from '../mail/mail.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthRedisService } from './auth-redis.service';
import { AuthSessionController } from './auth-session.controller';
import { AuthSessionService } from './auth-session.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TrustedOriginGuard } from '../../common/guards/trusted-origin.guard';
import { UserSessionRepository } from './repositories/user-session.repository';
import { PasswordRecoveryController } from './password-recovery.controller';
import { PasswordRecoveryService } from './password-recovery.service';
import { EmailVerificationController } from './email-verification.controller';
import { EmailVerificationService } from './email-verification.service';
import { VerificationLinkRepository } from './repositories/verification-link.repository';

@Module({
  imports: [ConfigModule, DatabaseModule, JwtModule.register({}), MailModule],
  controllers: [
    AuthController,
    AuthSessionController,
    PasswordRecoveryController,
    EmailVerificationController,
  ],
  providers: [
    AuthService,
    AuthRedisService,
    AuthSessionService,
    UserSessionRepository,
    JwtAuthGuard,
    TrustedOriginGuard,
    PasswordRecoveryService,
    EmailVerificationService,
    VerificationLinkRepository,
  ],
  // Other modules: import AuthModule, then @UseGuards(JwtAuthGuard)
  exports: [AuthService, AuthSessionService, JwtAuthGuard],
})
export class AuthModule {}
