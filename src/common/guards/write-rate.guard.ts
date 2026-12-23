import {
  CanActivate,
  ExecutionContext,
  HttpException,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from './jwt-auth.guard';

export class WriteRateException extends HttpException {
  constructor(readonly retryAfter: number) {
    super(`Thao tác quá nhanh. Vui lòng thử lại sau ${retryAfter} giây.`, 429);
  }
}

// Toggle rows disappear on DELETE. Limit PUT bursts per API process, while
// always allowing the user to undo a reaction or unfollow someone.
export class WriteRateGuard implements CanActivate {
  private readonly attempts = new Map<string, number[]>();

  constructor(private readonly maxPerMinute: number) {}

  canActivate(context: ExecutionContext) {
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) throw new UnauthorizedException();
    const id = user.sub.toLowerCase();
    const now = Date.now();
    const cutoff = now - 60_000;
    // Insertion order tracks the last accepted request per account.
    for (const [key, times] of this.attempts) {
      if (times[times.length - 1] > cutoff) break;
      this.attempts.delete(key);
    }
    const recent = (this.attempts.get(id) ?? []).filter((t) => t > cutoff);
    if (recent.length >= this.maxPerMinute) {
      throw new WriteRateException(Math.ceil((recent[0] - cutoff) / 1000));
    }
    this.attempts.delete(id);
    this.attempts.set(id, [...recent, now]);
    return true;
  }
}
