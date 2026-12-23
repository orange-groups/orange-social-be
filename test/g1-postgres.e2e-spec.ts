import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { FriendsService } from '../src/modules/friends/friends.service';
import { FriendsRepository } from '../src/modules/friends/repositories/friends.repository';
import { DrizzleService } from '../src/database/drizzle.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import * as schema from '../src/database/schema';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const url = process.env.G1_TEST_PG_URL;
// Explicit opt-in only: never read DATABASE_URL or project configuration.
const suite = url ? describe : describe.skip;
suite('G1 production repository/service on isolated PostgreSQL', () => {
  let client: postgres.Sql;
  let admin: postgres.Sql;
  const schemaName = `g1_qa_${randomUUID().replaceAll('-', '')}`;
  let service: FriendsService;
  const createInTransaction = jest
    .fn<Promise<{ id: string; created: boolean }>, []>()
    .mockResolvedValue({ id: 'mock-notification', created: true });
  const publishCreated = jest.fn();

  beforeAll(async () => {
    const parsed = new URL(url as string);
    if (
      parsed.hostname !== '127.0.0.1' ||
      parsed.port !== '54937' ||
      parsed.pathname !== '/postgres'
    ) {
      throw new Error(
        'G1 tests require the dedicated temporary localhost cluster on port 54937.',
      );
    }
    admin = postgres(url as string, { max: 1, prepare: false });
    await admin.unsafe(`CREATE SCHEMA "${schemaName}"`);
    client = postgres(url as string, {
      max: 8,
      prepare: false,
      connection: {
        statement_timeout: 5000,
        search_path: schemaName,
        application_name: schemaName,
      },
    });
    await client.unsafe(`
      CREATE TYPE request_status AS ENUM ('pending','accepted','rejected','cancelled');
      CREATE TABLE users (id uuid PRIMARY KEY, username varchar(50) NOT NULL, full_name varchar(150) NOT NULL, avatar_url text, deleted_at timestamptz);
      CREATE TABLE friend_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid NOT NULL REFERENCES users(id), receiver_id uuid NOT NULL REFERENCES users(id), status request_status NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), CHECK(sender_id <> receiver_id));
      CREATE UNIQUE INDEX friend_requests_pending_unique ON friend_requests(sender_id,receiver_id) WHERE status='pending';
      CREATE TABLE friendships(user_id uuid NOT NULL REFERENCES users(id), friend_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,friend_id), CHECK(user_id <> friend_id));
    `);
    await client.unsafe(
      await readFile(
        resolve(__dirname, '../migrations/0007_user_blocks.sql'),
        'utf8',
      ),
    );
    const provider = {
      db: drizzle(client, { schema }),
    } as unknown as DrizzleService;
    service = new FriendsService(new FriendsRepository(provider), provider, {
      createInTransaction,
      publishCreated,
      publishRelationshipChange: jest.fn(),
    } as unknown as NotificationsService);
  });
  beforeEach(async () => {
    jest.clearAllMocks();
    createInTransaction.mockResolvedValue({
      id: 'mock-notification',
      created: true,
    });
    await client`TRUNCATE friend_requests, friendships, users CASCADE`;
    await client`INSERT INTO users(id,username,full_name) VALUES (${A},'a','A'), (${B},'b','B')`;
  });
  afterAll(async () => {
    try {
      if (client) await client.end();
    } finally {
      if (admin) {
        try {
          await admin.unsafe(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
        } finally {
          await admin.end();
        }
      }
    }
  });
  const invitation = () => service.sendRequest(A, B);
  async function state() {
    const requests = await client<
      { status: string }[]
    >`SELECT status FROM friend_requests ORDER BY created_at,id`;
    const friends =
      await client`SELECT user_id,friend_id FROM friendships ORDER BY user_id`;
    return { requests, friends };
  }
  async function race(operations: (() => Promise<unknown>)[]) {
    // A real held user-row lock ensures both operations enter and queue before release.
    let unlock: () => void = () => undefined;
    let locked: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const release = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const blocker = client.begin(async (tx) => {
      await tx`SELECT id FROM users ORDER BY id FOR NO KEY UPDATE`;
      locked();
      await release;
    });
    await held;
    const pending = operations.map((work) => work());
    // Wait until both clients are actually blocked on a database lock.
    try {
      const deadline = Date.now() + 3000;
      while (true) {
        const [row] =
          await client`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND application_name=${schemaName}`;
        if (Number(row.count) >= operations.length) break;
        if (Date.now() >= deadline)
          throw new Error(
            'Concurrent operations did not both reach PostgreSQL locks.',
          );
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    } finally {
      unlock();
      await blocker;
    }
    return Promise.allSettled(pending);
  }
  it('serializes opposite sends into one pending invitation and one notification call', async () => {
    const result = await race([
      () => service.sendRequest(A, B),
      () => service.sendRequest(B, A),
    ]);
    expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await state()).requests.map((r) => r.status)).toEqual(['pending']);
    expect(createInTransaction).toHaveBeenCalledTimes(1);
  });
  it('deduplicates concurrent same-direction retries', async () => {
    const result = await race([invitation, invitation]);
    expect(result.every((r) => r.status === 'fulfilled')).toBe(true);
    expect((await state()).requests).toHaveLength(1);
    expect(createInTransaction).toHaveBeenCalledTimes(1);
  });
  it.each(['reject', 'cancel'] as const)(
    'serializes accept versus %s into one valid terminal state',
    async (other) => {
      const { id } = await invitation();
      jest.clearAllMocks();
      const result = await race([
        () => service.acceptRequest(B, id),
        () =>
          other === 'reject'
            ? service.rejectRequest(B, id)
            : service.cancelRequest(A, id),
      ]);
      expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const { requests, friends } = await state();
      expect([
        'accepted',
        other === 'reject' ? 'rejected' : 'cancelled',
      ]).toContain(requests[0].status);
      expect(friends).toHaveLength(requests[0].status === 'accepted' ? 2 : 0);
      expect(createInTransaction).toHaveBeenCalledTimes(
        requests[0].status === 'accepted' ? 1 : 0,
      );
    },
  );
  it('concurrent accept retries create exactly two symmetric rows and notify once', async () => {
    const { id } = await invitation();
    jest.clearAllMocks();
    const result = await race([
      () => service.acceptRequest(B, id),
      () => service.acceptRequest(B, id),
    ]);
    expect(result.every((r) => r.status === 'fulfilled')).toBe(true);
    expect((await state()).friends).toEqual([
      { user_id: A, friend_id: B },
      { user_id: B, friend_id: A },
    ]);
    expect(createInTransaction).toHaveBeenCalledTimes(1);
  });
  it('unfriends symmetrically under concurrent retries and stale accepted ID cannot restore it', async () => {
    const { id } = await invitation();
    await service.acceptRequest(B, id);
    jest.clearAllMocks();
    const result = await race([
      () => service.removeFriend(A, B),
      () => service.removeFriend(B, A),
    ]);
    expect(result.every((r) => r.status === 'fulfilled')).toBe(true);
    await expect(service.acceptRequest(B, id)).rejects.toMatchObject({
      status: 409,
    });
    expect((await state()).friends).toHaveLength(0);
    expect((await state()).requests[0].status).toBe('accepted');
    expect(createInTransaction).not.toHaveBeenCalled();
    const fresh = await invitation();
    expect(fresh.id).not.toBe(id);
    await service.acceptRequest(B, fresh.id);
    expect((await state()).friends).toHaveLength(2);
  });
  it('serializes accepted retry against unfriend without resurrecting the old relationship', async () => {
    const { id } = await invitation();
    await service.acceptRequest(B, id);
    const result = await race([
      () => service.acceptRequest(B, id),
      () => service.removeFriend(A, B),
    ]);
    expect(result[1].status).toBe('fulfilled');
    expect((await state()).friends).toHaveLength(0);
    await expect(service.acceptRequest(B, id)).rejects.toMatchObject({
      status: 409,
    });
    expect(await service.getRelationship(A, B)).toEqual({
      status: 'none',
      requestId: null,
    });
    expect(await service.getRelationship(B, A)).toEqual({
      status: 'none',
      requestId: null,
    });
    expect(await service.countFriends(A)).toBe(0);
    expect(await service.countFriends(B)).toBe(0);
    expect(await service.areFriends(A, B)).toBe(false);
  });
  it('rolls back accepted status and symmetric rows when notification persistence fails', async () => {
    const { id } = await invitation();
    jest.clearAllMocks();
    createInTransaction.mockRejectedValueOnce(
      new Error('isolated notification failure'),
    );
    await expect(service.acceptRequest(B, id)).rejects.toThrow(
      'isolated notification failure',
    );
    expect((await state()).requests[0].status).toBe('pending');
    expect((await state()).friends).toHaveLength(0);
    expect(publishCreated).not.toHaveBeenCalled();
  });
  it('enforces rejection cooldown from stored state but cancellation starts a fresh lifecycle immediately', async () => {
    const first = await invitation();
    await service.rejectRequest(B, first.id);
    await expect(invitation()).rejects.toMatchObject({ status: 409 });
    await client`UPDATE friend_requests SET created_at = now() - interval '25 hours', updated_at = now() - interval '24 hours' WHERE id=${first.id}`;
    const second = await invitation();
    expect(second.id).not.toBe(first.id);
    await service.cancelRequest(A, second.id);
    const third = await invitation();
    expect(third.id).not.toBe(second.id);
    expect((await state()).requests).toHaveLength(3);
  });
});
