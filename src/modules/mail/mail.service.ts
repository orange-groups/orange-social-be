import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { passwordResetHtml } from './password-reset.template';
import type {
  PasswordResetMailInput,
  SentMail,
  TransactionalMailInput,
  VerificationMailInput,
} from './types/mail.types';

const RESEND_URL = 'https://api.resend.com/emails';
const RESEND_TIMEOUT_MS = 5_000;

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  assertConfigured(): void {
    this.getSettings();
  }

  sendPasswordReset(input: PasswordResetMailInput): Promise<SentMail> {
    return this.sendTransactionalEmail({
      to: input.to,
      subject: 'Orange Social - Đặt lại mật khẩu',
      text: `Đặt lại mật khẩu Orange Social\n\nMở liên kết sau để tạo mật khẩu mới:\n${input.resetUrl}\n\nLiên kết chỉ dùng được một lần và hết hạn sau 15 phút. Đừng chia sẻ liên kết này với bất kỳ ai.\n\nNếu bạn không gửi yêu cầu này, hãy bỏ qua email. Mật khẩu của bạn vẫn giữ nguyên.`,
      html: passwordResetHtml(input.resetUrl),
      idempotencyKey: `password-reset/${input.requestId}`,
    });
  }

  sendVerificationCode(input: VerificationMailInput): Promise<SentMail> {
    return this.sendTransactionalEmail({
      to: input.to,
      subject: 'Orange Social - Xác minh địa chỉ email',
      text: `Mã xác minh email của bạn là:\n\n${input.code}\n\nMã dùng một lần và có hiệu lực trong ${input.expiresInMinutes} phút. Chỉ nhập mã trên Orange Social. Không chia sẻ mã với bất kỳ ai.\n\nNếu bạn không gửi yêu cầu này, hãy bỏ qua email.`,
      idempotencyKey: `verify-email/${input.requestId}`,
    });
  }

  private getSettings() {
    const apiKey = this.config.get<string>('RESEND_API_KEY')?.trim();
    const from = this.config.get<string>('MAIL_FROM')?.trim();
    if (!apiKey || !from) {
      throw new ServiceUnavailableException(
        'Dịch vụ email chưa được cấu hình.',
      );
    }
    return { apiKey, from };
  }

  private async sendTransactionalEmail({
    idempotencyKey,
    ...email
  }: TransactionalMailInput): Promise<SentMail> {
    const { apiKey, from } = this.getSettings();
    let status: number | undefined;
    try {
      const response = await fetch(RESEND_URL, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({ from, ...email }),
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      });
      status = response.status;
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('Resend rejected the email.');
      }

      const result: unknown = await response.json();
      if (
        !result ||
        typeof result !== 'object' ||
        !('id' in result) ||
        typeof result.id !== 'string' ||
        !result.id.trim()
      ) {
        throw new Error('Resend did not return a message ID.');
      }
      return { providerMessageId: result.id };
    } catch {
      this.logger.warn(
        `Resend email delivery failed (${status ?? 'network error'}).`,
      );
      throw new ServiceUnavailableException('Không gửi được email.');
    }
  }
}
