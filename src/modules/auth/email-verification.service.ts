import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { MailService } from '../mail/mail.service';
import type { AccessTokenPayload } from './auth-session.service';
import type { VerificationRequestResult } from './dto/verify-email.dto';
import { UserSessionRepository } from './repositories/user-session.repository';
import {
  RESEND_SECONDS,
  VERIFICATION_MINUTES,
  VerificationLinkRepository,
} from './repositories/verification-link.repository';

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly users: UserSessionRepository,
    private readonly links: VerificationLinkRepository,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  private digest(email: string, version: number, token: string) {
    return createHmac(
      'sha256',
      this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    )
      .update(JSON.stringify(['verify-email', email, version, token]))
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
    const frontend = this.config.get<string>('FRONTEND_URL') ?? '';
    const base = URL.canParse(frontend) ? new URL(frontend) : null;
    if (
      !base ||
      !['http:', 'https:'].includes(base.protocol) ||
      base.username ||
      base.password
    ) {
      throw new ServiceUnavailableException('Chưa cấu hình liên kết xác minh.');
    }
    const requestId = randomUUID();
    const wait = await this.links.reserve(user.id, requestId);
    if (wait > 0) return { status: 'cooldown', retryAfterSeconds: wait };

    const token = `${user.id}.${randomBytes(32).toString('hex')}`;
    const link = new URL('/verify-email/confirm', base);
    link.hash = `token=${token}`;
    const digest = this.digest(user.email, user.tokenVersion, token);
    await this.mail.sendVerificationLink({
      to: user.email,
      verificationUrl: link.href,
      expiresInMinutes: VERIFICATION_MINUTES,
      requestId,
    });
    await this.links.activate(user.id, requestId, digest);
    return { status: 'sent', retryAfterSeconds: RESEND_SECONDS };
  }

  async confirm(token: string) {
    const [id] = token.split('.');
    const user = await this.users.findById(id);
    if (
      !user ||
      user.isEmailVerified ||
      !(await this.links.consume(
        id,
        this.digest(user.email, user.tokenVersion, token),
      ))
    ) {
      throw new BadRequestException('Liên kết không hợp lệ hoặc đã hết hạn.');
    }
    if (!(await this.users.verifyEmail(id, user.email, user.tokenVersion)))
      throw new ConflictException('Thông tin tài khoản đã thay đổi.');
    return { isEmailVerified: true, userId: id };
  }
}
