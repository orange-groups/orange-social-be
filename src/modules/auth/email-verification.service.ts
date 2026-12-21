import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { MailService } from '../mail/mail.service';
import type { AccessTokenPayload } from './auth-session.service';
import type { VerificationRequestResult } from './dto/verify-email.dto';
import { UserSessionRepository } from './repositories/user-session.repository';
import {
  RESEND_SECONDS,
  VERIFICATION_MINUTES,
  VerificationCodeRepository,
} from './repositories/verification-code.repository';

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly users: UserSessionRepository,
    private readonly codes: VerificationCodeRepository,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  private digest(actor: AccessTokenPayload, code: string) {
    return createHmac(
      'sha256',
      this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    )
      .update(
        JSON.stringify([
          'verify-email',
          actor.sub,
          actor.email,
          actor.tokenVersion,
          code,
        ]),
      )
      .digest('hex');
  }

  async request(actor: AccessTokenPayload): Promise<VerificationRequestResult> {
    const user = await this.users.findById(actor.sub);
    if (
      !user ||
      user.email !== actor.email ||
      user.tokenVersion !== actor.tokenVersion
    )
      throw new UnauthorizedException();
    if (user.isEmailVerified)
      return { status: 'verified', retryAfterSeconds: 0 };

    this.mail.assertConfigured();
    const requestId = randomUUID();
    const wait = await this.codes.reserve(user.id, requestId);
    if (wait > 0) return { status: 'cooldown', retryAfterSeconds: wait };

    const code = randomInt(1_000_000).toString().padStart(6, '0');
    await this.mail.sendVerificationCode({
      to: user.email,
      code,
      expiresInMinutes: VERIFICATION_MINUTES,
      requestId,
    });
    await this.codes.activate(user.id, requestId, this.digest(actor, code));
    return { status: 'sent', retryAfterSeconds: RESEND_SECONDS };
  }

  async confirm(actor: AccessTokenPayload, code: string) {
    if (!(await this.codes.consume(actor.sub, this.digest(actor, code))))
      throw new BadRequestException('Mã xác minh không đúng hoặc đã hết hạn.');
    if (
      !(await this.users.verifyEmail(
        actor.sub,
        actor.email,
        actor.tokenVersion,
      ))
    )
      throw new ConflictException('Thông tin tài khoản đã thay đổi.');
    return { isEmailVerified: true };
  }
}
