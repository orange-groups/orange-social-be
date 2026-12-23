import {
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis as UpstashRedis } from '@upstash/redis';
import Redis from 'ioredis';

interface AuthRedisClient {
  set(
    key: string,
    value: string,
    options: { ex: number; nx: true } | { ex: number; nx?: never },
  ): Promise<unknown>;
  del(key: string): Promise<number>;
  getdel(key: string): Promise<string | null>;
  eval(
    script: string,
    keys: string[],
    args: (string | number)[],
  ): Promise<unknown>;
}

@Injectable()
export class AuthRedisService implements OnModuleDestroy {
  private readonly logger = new Logger(AuthRedisService.name);
  private connection?: Redis;

  constructor(private readonly config: ConfigService) {}

  client(): AuthRedisClient {
    const redisUrl = this.config.get<string>('REDIS_URL')?.trim();
    if (redisUrl) {
      const redis = this.connect(redisUrl);
      return {
        set: (key, value, { ex, nx }) =>
          nx
            ? redis.set(key, value, 'EX', ex, 'NX')
            : redis.set(key, value, 'EX', ex),
        del: (key) => redis.del(key),
        getdel: (key) => redis.getdel(key),
        eval: (script, keys, args) =>
          redis.eval(script, keys.length, ...keys, ...args),
      };
    }

    const url = this.config.get<string>('UPSTASH_REDIS_REST_URL');
    const token = this.config.get<string>('UPSTASH_REDIS_REST_TOKEN');
    if (!url || !token) {
      throw new ServiceUnavailableException('Redis chưa được cấu hình.');
    }
    return new UpstashRedis({
      url,
      token,
      retry: false,
      signal: () => AbortSignal.timeout(5000),
    });
  }

  private connect(url: string): Redis {
    if (!this.connection || this.connection.status === 'end') {
      this.connection = new Redis(url, {
        family: 0,
        connectTimeout: 5000,
        commandTimeout: 5000,
        // Never replay one-time token consumption after a dropped connection.
        retryStrategy: () => null,
        autoResendUnfulfilledCommands: false,
      });
      this.connection.on('error', () => {
        this.logger.warn('Redis connection failed.');
      });
    }
    return this.connection;
  }

  onModuleDestroy(): void {
    this.connection?.disconnect();
  }
}
