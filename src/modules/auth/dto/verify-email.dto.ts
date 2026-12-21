import { IsString, Matches } from 'class-validator';

export class VerifyEmailDto {
  @IsString()
  @Matches(/^\d{6}$/)
  code!: string;
}

export type VerificationRequestResult = {
  status: 'sent' | 'cooldown' | 'verified';
  retryAfterSeconds: number;
};
