import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from '@upstash/redis';

export const VERIFICATION_MINUTES = 10;
export const RESEND_SECONDS = 60;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

// Serialize concurrent requests across instances, including requests from other tabs.
const RESERVE = `
  if tonumber(redis.call('GET', KEYS[2]) or '0') >= tonumber(ARGV[3]) then
    return math.max(1, redis.call('TTL', KEYS[2]))
  end
  if not redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2], 'NX') then
    return math.max(1, redis.call('TTL', KEYS[1]))
  end
  if redis.call('INCR', KEYS[2]) == 1 then redis.call('EXPIRE', KEYS[2], 3600) end
  return 0
`;

// A delayed provider response must not overwrite a newer code.
const ACTIVATE = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
  redis.call('HSET', KEYS[2], 'digest', ARGV[2], 'remaining', ARGV[3])
  redis.call('EXPIRE', KEYS[2], ARGV[4])
  return 1
`;

// Only one concurrent confirmation can consume the code. Failed attempts never extend expiry.
const CONSUME = `
  local digest = redis.call('HGET', KEYS[1], 'digest')
  if not digest then return 0 end
  if digest == ARGV[1] then
    redis.call('DEL', KEYS[1])
    return 1
  end
  if redis.call('HINCRBY', KEYS[1], 'remaining', -1) <= 0 then
    redis.call('DEL', KEYS[1])
  end
  return 0
`;

@Injectable()
export class VerificationCodeRepository {
  constructor(private readonly config: ConfigService) {}

  private async run(
    id: string,
    script: string,
    keys: string[],
    args: (string | number)[],
  ): Promise<number> {
    try {
      const redis = new Redis({
        url: this.config.getOrThrow<string>('UPSTASH_REDIS_REST_URL'),
        token: this.config.getOrThrow<string>('UPSTASH_REDIS_REST_TOKEN'),
        retry: false,
        signal: AbortSignal.timeout(5000),
      });
      const result = await redis.eval(
        script,
        keys.map((key) => `email-verify:{${id}}:${key}`),
        args,
      );
      if (typeof result === 'number' && Number.isInteger(result) && result >= 0)
        return result;
    } catch {
      // Do not expose the Redis request, keys or arguments in error logs.
    }
    throw new ServiceUnavailableException('Tạm thời chưa thể xác minh email.');
  }

  reserve(id: string, requestId: string) {
    return this.run(
      id,
      RESERVE,
      ['cooldown', 'hour'],
      [requestId, RESEND_SECONDS, MAX_SENDS_PER_HOUR],
    );
  }

  async activate(id: string, requestId: string, digest: string) {
    const saved = await this.run(
      id,
      ACTIVATE,
      ['cooldown', 'code'],
      [requestId, digest, MAX_ATTEMPTS, VERIFICATION_MINUTES * 60],
    );
    if (saved !== 1)
      throw new ServiceUnavailableException('Vui lòng yêu cầu mã mới.');
  }

  async consume(id: string, digest: string) {
    return (await this.run(id, CONSUME, ['code'], [digest])) === 1;
  }
}
