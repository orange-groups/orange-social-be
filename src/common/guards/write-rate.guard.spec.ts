import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { WriteRateException, WriteRateGuard } from './write-rate.guard';

function request(sub?: string) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user: sub ? { sub } : undefined }),
    }),
  } as unknown as ExecutionContext;
}

describe('WriteRateGuard', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('requires an authenticated identity', () => {
    const guard = new WriteRateGuard(2);
    expect(() => guard.canActivate(request())).toThrow(UnauthorizedException);
  });

  it('expires the oldest slot without extending the limit on rejected requests', () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(0);
    const follows = new WriteRateGuard(2);
    const reactions = new WriteRateGuard(2);
    const a = request('A');
    follows.canActivate(a);
    clock.mockReturnValue(10_000);
    follows.canActivate(a);
    expect(() => follows.canActivate(a)).toThrow(WriteRateException);
    expect(follows.canActivate(request('B'))).toBe(true);
    expect(reactions.canActivate(a)).toBe(true);
    clock.mockReturnValue(59_999);
    expect(() => follows.canActivate(a)).toThrow(new WriteRateException(1));
    clock.mockReturnValue(60_000);
    expect(follows.canActivate(a)).toBe(true);
    expect(() => follows.canActivate(a)).toThrow(new WriteRateException(10));
    clock.mockReturnValue(130_000);
    expect(follows.canActivate(a)).toBe(true);
  });
});
