import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AccessTokenPayload } from './auth-session.service';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { EmailVerificationService } from './email-verification.service';

@Controller('auth/verify-email')
@UseGuards(JwtAuthGuard)
export class EmailVerificationController {
  constructor(private readonly verification: EmailVerificationService) {}

  @Post('request')
  @HttpCode(200)
  request(@CurrentUser() actor: AccessTokenPayload, @Body() body: unknown) {
    if (
      body != null &&
      (typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length)
    ) {
      throw new BadRequestException('Không cần cung cấp địa chỉ email.');
    }
    return this.verification.request(actor);
  }

  @Post()
  @HttpCode(200)
  confirm(
    @CurrentUser() actor: AccessTokenPayload,
    @Body() dto: VerifyEmailDto,
  ) {
    return this.verification.confirm(actor, dto.code);
  }
}
