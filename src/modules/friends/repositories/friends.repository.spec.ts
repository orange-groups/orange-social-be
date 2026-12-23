import { drizzle } from 'drizzle-orm/pg-proxy';
import { DrizzleService } from '../../../database/drizzle.service';
import type { DatabaseTransaction } from '../../../database/types/transaction';
import { FriendsRepository } from './friends.repository';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

// Executes Drizzle's real SQL compiler against a local callback. No DB or env.
// These assertions verify query contracts, not database lock acquisition/races.
describe('FriendsRepository G1 SQL contracts', () => {
  let queries: { sql: string; params: unknown[] }[];
  let rows: unknown[][];
  let tx: DatabaseTransaction;
  let repository: FriendsRepository;

  beforeEach(() => {
    queries = [];
    rows = [];
    const db = drizzle((sql, params) => {
      queries.push({ sql, params });
      return Promise.resolve({ rows });
    });
    tx = db as unknown as DatabaseTransaction;
    repository = new FriendsRepository({ db } as unknown as DrizzleService);
  });

  it('locks active users in stable UUID order using NO KEY UPDATE for either direction', async () => {
    rows = [[A], [B]];
    await expect(repository.lockActivePair(tx, B, A)).resolves.toBe(true);
    await expect(repository.lockActivePair(tx, A, B)).resolves.toBe(true);
    for (const query of queries) {
      expect(query.sql).toMatch(/"users"\."deleted_at" is null/);
      expect(query.sql).toMatch(
        /order by "users"\."id" asc for no key update$/,
      );
    }
    expect(queries[0].params).toEqual([B, A]);
    expect(queries[1].params).toEqual([A, B]);
  });

  it('checks both block directions in a fresh statement after the pair lock', async () => {
    rows = [[A], [B]];
    await expect(repository.lockPair(tx, A, B)).resolves.toBe(true);
    expect(queries[0].sql).toMatch(/for no key update$/);
    expect(queries[1].sql).toContain('FROM user_blocks');
    expect(queries[1].params).toEqual([A, B, B, A]);
  });

  it('does not treat one active user as a complete pair', async () => {
    rows = [[A]];
    await expect(repository.lockPair(tx, A, B)).resolves.toBe(false);
  });

  it('removes both directed edges in one DELETE, leaving other pairs untouched', async () => {
    await repository.deleteFriendshipPair(tx, A, B);
    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toContain(
      'delete from "friendships" where (("friendships"."user_id" = $1 and "friendships"."friend_id" = $2) or ("friendships"."user_id" = $3 and "friendships"."friend_id" = $4))',
    );
    expect(queries[0].params).toEqual([A, B, B, A]);
  });

  it('cancels only pending requests in either direction and returns their ids', async () => {
    await repository.cancelPairRequests(tx, A, B);
    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toMatch(
      /^update "friend_requests" set "status" = \$1/,
    );
    expect(queries[0].sql).toMatch(/returning "id"$/);
    expect(queries[0].params).toEqual([
      'cancelled',
      expect.any(String),
      'pending',
      A,
      B,
      B,
      A,
    ]);
  });

  it('restores only cancelled requests of the pair by id', async () => {
    const id = '00000000-0000-4000-8000-0000000000c1';
    await repository.restorePairRequests(tx, A, B, [id]);
    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toMatch(
      /^update "friend_requests" set "status" = \$1/,
    );
    expect(queries[0].sql).toContain('"friend_requests"."id" in ($3)');
    expect(queries[0].params).toEqual([
      'pending',
      expect.any(String),
      id,
      'cancelled',
      A,
      B,
      B,
      A,
    ]);
  });

  it('does not query when there are no requests to restore', async () => {
    await repository.restorePairRequests(tx, A, B, []);
    expect(queries).toHaveLength(0);
  });

  it('uses a row lock on request state after pair discovery', async () => {
    await repository.findRequestForUpdate(tx, A);
    expect(queries[0].sql).toMatch(
      /where "friend_requests"\."id" = \$1 for update$/,
    );
    expect(queries[0].params).toEqual([A]);
  });

  it('changes only the expected state, preserving terminal history from stale actions', async () => {
    await repository.transitionRequest(tx, A, 'pending', 'rejected');
    expect(queries[0].sql).toMatch(
      /update "friend_requests" set "status" = \$1, "updated_at" = \$2 where \("friend_requests"\."id" = \$3 and "friend_requests"\."status" = \$4\) returning/,
    );
    expect(queries[0].params).toEqual([
      'rejected',
      expect.any(String),
      A,
      'pending',
    ]);
  });

  it('creates both friendship directions in one insert with conflict protection', async () => {
    await repository.insertFriendshipPair(tx, A, B);
    expect(queries[0].sql).toMatch(/^insert into "friendships"/);
    expect(queries[0].sql).toMatch(/on conflict do nothing$/);
    expect(queries[0].params).toEqual([A, B, B, A]);
  });

  it('finds pending requests in both directions rather than only outgoing', async () => {
    await repository.findPendingPair(tx, A, B);
    expect(queries[0].sql).toMatch(/"friend_requests"\."status" = \$1/);
    expect(queries[0].sql).toContain(' or ');
    expect(queries[0].params).toEqual(['pending', A, B, B, A, 1]);
  });
  it('selects latest rejection only for the same sender and receiver direction', async () => {
    await repository.findRejectedRequest(tx, A, B);
    expect(queries[0].sql).toMatch(
      /order by "friend_requests"\."updated_at" desc, "friend_requests"\."id" desc limit \$4$/,
    );
    expect(queries[0].params).toEqual([A, B, 'rejected', 1]);
  });
});
