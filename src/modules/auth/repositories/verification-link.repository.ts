import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AuthRedisService } from '../auth-redis.service';

export const VERIFICATION_MINUTES = 10;
export const RESEND_SECONDS = 60;
const MAX_SENDS_PER_HOUR = 5;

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

// A delayed provider response must not overwrite a newer link.
const ACTIVATE = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
  redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
  return 1
`;

// Invalid submissions must not revoke another user's valid link.
const CONSUME = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
  return redis.call('DEL', KEYS[1])
`;

@Injectable()
export class VerificationLinkRepository {
  constructor(private readonly redisService: AuthRedisService) {}

  private async run(
    id: string,
    script: string,
    keys: string[],
    args: (string | number)[],
  ): Promise<number> {
    try {
      const redis = this.redisService.client();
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
      ['cooldown', 'link'],
      [requestId, digest, VERIFICATION_MINUTES * 60],
    );
    if (saved !== 1)
      throw new ServiceUnavailableException('Vui lòng yêu cầu liên kết mới.');
  }

  async consume(id: string, digest: string) {
    return (await this.run(id, CONSUME, ['link'], [digest])) === 1;
  }
}
