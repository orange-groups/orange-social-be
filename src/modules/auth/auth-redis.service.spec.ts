import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { AuthRedisService } from './auth-redis.service';
import { VerificationCodeRepository } from './repositories/verification-code.repository';

const mockConnection = {
  status: 'ready',
  on: jest.fn(),
  set: jest.fn(),
  getdel: jest.fn(),
  eval: jest.fn(),
  disconnect: jest.fn(),
};
jest.mock('ioredis', () => jest.fn(() => mockConnection));

describe('AuthRedisService', () => {
  const service = new AuthRedisService(
    new ConfigService({ REDIS_URL: 'redis://redis.example.invalid:6379' }),
  );

  it('uses native Redis expiry and atomic password reset operations', async () => {
    const client = service.client();
    await client.set('limit', '1', { ex: 60, nx: true });
    await client.set('reset', 'user', { ex: 900 });
    expect(mockConnection.set).toHaveBeenCalledWith(
      'limit',
      '1',
      'EX',
      60,
      'NX',
    );
    expect(mockConnection.set).toHaveBeenCalledWith('reset', 'user', 'EX', 900);
    mockConnection.getdel.mockResolvedValueOnce('user');
    await expect(client.getdel('reset')).resolves.toBe('user');
    expect(mockConnection.getdel).toHaveBeenCalledWith('reset');
  });

  it('passes the key count and ordered script arguments for verification', async () => {
    const codes = new VerificationCodeRepository(service);
    mockConnection.eval.mockResolvedValueOnce(0);
    await expect(codes.reserve('user', 'request')).resolves.toBe(0);
    expect(mockConnection.eval).toHaveBeenCalledWith(
      expect.any(String),
      2,
      'email-verify:{user}:cooldown',
      'email-verify:{user}:hour',
      'request',
      60,
      5,
    );
  });

  it('shares one connection and disconnects on shutdown', () => {
    service.client();
    service.client();
    expect(Redis).toHaveBeenCalledTimes(1);
    service.onModuleDestroy();
    expect(mockConnection.disconnect).toHaveBeenCalledTimes(1);
  });
});
