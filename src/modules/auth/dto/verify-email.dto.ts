import { IsString, Matches } from 'class-validator';

export class VerifyEmailDto {
  @IsString()
  @Matches(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.[a-f0-9]{64}$/)
  token!: string;
}

export type VerificationRequestResult = {
  status: 'sent' | 'cooldown' | 'verified';
  retryAfterSeconds: number;
};
