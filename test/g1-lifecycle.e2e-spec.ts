import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureHttpApi } from '../src/common/configure-http-api';
import { DrizzleService } from '../src/database/drizzle.service';
import { AuthSessionService } from '../src/modules/auth/auth-session.service';
import { FriendsRepository } from '../src/modules/friends/repositories/friends.repository';
import type {
  FriendRequestRecord,
  FriendRequestStatus,
} from '../src/modules/friends/types/friends.types';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import type { CreateNotificationInput } from '../src/modules/notifications/types/create-notification.types';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const ID = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-29T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

// Stateful repository double: proves service/HTTP orchestration, not PostgreSQL locks.
describe('G1 friend lifecycle regression (isolated repository double)', () => {
  let app: INestApplication<App>;
  let records: Map<string, FriendRequestRecord>;
  let edges: Set<string>;
  let notifications: CreateNotificationInput[];
  let events: string[];
  let sequence: number;
  const publishRelationshipChange = jest.fn((id: string) => {
    expect([A, B]).toContain(id);
    expect(events.at(-1)).toBe('commit');
  });
  const tx = {};
  const edge = (a: string, b: string) => `${a}:${b}`;
  const pairRequests = (a: string, b: string) =>
    [...records.values()].filter(
      (r) =>
        (r.senderId === a && r.receiverId === b) ||
        (r.senderId === b && r.receiverId === a),
    );
  const lookup = (id: string) => records.get(id);
  const repository = {
    lockPair: jest.fn((_tx: unknown, a: string, b: string) => {
      events.push('pair-lock');
      return Promise.resolve(
        a !== b && [A, B, C].includes(a) && [A, B, C].includes(b),
      );
    }),
    findRequest: jest.fn((_tx: unknown, id: string) =>
      Promise.resolve(lookup(id)),
    ),
    findIncomingRequestSender: jest.fn(
      (_tx: unknown, id: string, actor: string) =>
        Promise.resolve(
          lookup(id)?.receiverId === actor ? lookup(id)?.senderId : undefined,
        ),
    ),
    findRequestForUpdate: jest.fn((_tx: unknown, id: string) => {
      events.push('request-lock');
      return Promise.resolve(lookup(id));
    }),
    findActiveUserSummary: jest.fn((_tx: unknown, id: string) =>
      Promise.resolve({
        id,
        username: 'test',
        fullName: 'Test User',
        avatarUrl: null,
      }),
    ),
    getRelationship: jest.fn((a: string, b: string) => {
      events.push('relationship');
      const pending = pairRequests(a, b).find((r) => r.status === 'pending');
      return Promise.resolve(
        edges.has(edge(a, b)) || edges.has(edge(b, a))
          ? { status: 'friends', requestId: null }
          : pending
            ? {
                status:
                  pending.senderId === a
                    ? 'outgoing_request'
                    : 'incoming_request',
                requestId: pending.id,
              }
            : { status: 'none', requestId: null },
      );
    }),
    findPendingPair: jest.fn((_tx: unknown, a: string, b: string) =>
      Promise.resolve(pairRequests(a, b).find((r) => r.status === 'pending')),
    ),
    findRejectedRequest: jest.fn((_tx: unknown, a: string, b: string) =>
      Promise.resolve(
        pairRequests(a, b)
          .filter((r) => r.senderId === a && r.status === 'rejected')
          .sort((x, y) => y.updatedAt.getTime() - x.updatedAt.getTime())[0],
      ),
    ),
    insertRequest: jest.fn(
      (_tx: unknown, senderId: string, receiverId: string) => {
        const row: FriendRequestRecord = {
          id: `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`,
          senderId,
          receiverId,
          status: 'pending',
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        records.set(row.id, row);
        return Promise.resolve(row);
      },
    ),
    transitionRequest: jest.fn(
      (
        _tx: unknown,
        id: string,
        expected: FriendRequestStatus,
        next: FriendRequestStatus,
      ) => {
        events.push('transition');
        const row = lookup(id);
        if (!row || row.status !== expected) return Promise.resolve(undefined);
        const changed = { ...row, status: next, updatedAt: new Date() };
        records.set(id, changed);
        return Promise.resolve(changed);
      },
    ),
    insertFriendshipPair: jest.fn((_tx: unknown, a: string, b: string) => {
      edges.add(edge(a, b));
      edges.add(edge(b, a));
      return Promise.resolve();
    }),
    deleteFriendshipPair: jest.fn((_tx: unknown, a: string, b: string) => {
      events.push('delete-pair');
      edges.delete(edge(a, b));
      edges.delete(edge(b, a));
      return Promise.resolve();
    }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DrizzleService)
      .useValue({
        db: {
          transaction: async (work: (client: object) => Promise<unknown>) => {
            const result = await work(tx);
            events.push('commit');
            return result;
          },
        },
      })
      .overrideProvider(AuthSessionService)
      .useValue({
        verifyAccessToken: (sub: string) => Promise.resolve({ sub }),
      })
      .overrideProvider(FriendsRepository)
      .useValue(repository)
      .overrideProvider(NotificationsService)
      .useValue({
        createInTransaction: (_tx: unknown, input: CreateNotificationInput) => {
          events.push('notification');
          notifications.push(input);
          return Promise.resolve({ id: input.deduplicationKey, created: true });
        },
        publishRelationshipChange,
        publishCreated: () => {
          expect(events.at(-1)).toBe('commit');
        },
      })
      .compile();
    app = module.createNestApplication();
    configureHttpApi(app);
    await app.init();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(NOW);
    records = new Map([
      [
        ID,
        {
          id: ID,
          senderId: A,
          receiverId: B,
          status: 'pending',
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    ]);
    edges = new Set();
    notifications = [];
    events = [];
    sequence = 1;
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => app.close());
  const action = (verb: 'post' | 'delete', path: string, actor = B) =>
    request(app.getHttpServer())
      [verb](path)
      .set('Authorization', `Bearer ${actor}`);
  const reject = (actor = B) =>
    action('post', `/friends/requests/${ID}/reject`, actor);
  const accept = (id = ID) => action('post', `/friends/requests/${id}/accept`);
  const send = (actor = A, target = B) =>
    action('post', '/friends/requests', actor).send({ receiverId: target });
  const unfriend = (actor = A, target = B) =>
    action('delete', `/friends/${target}`, actor);

  it.each([A, C])(
    'rejects a non-recipient %s without a state change',
    async (actor) => {
      await reject(actor).expect(404);
      expect(publishRelationshipChange).not.toHaveBeenCalled();
      expect(records.get(ID)?.status).toBe('pending');
      expect(notifications).toHaveLength(0);
    },
  );
  it('refreshes the recipient once when the sender cancels', async () => {
    await action('delete', `/friends/requests/${ID}`, A).expect(200);
    await action('delete', `/friends/requests/${ID}`, A).expect(200);
    expect(publishRelationshipChange).toHaveBeenCalledTimes(1);
    expect(publishRelationshipChange).toHaveBeenCalledWith(B);
  });
  it('rejects once, retries successfully, and never notifies or creates friendship', async () => {
    const result = await reject().expect(200);
    expect(result.body).toEqual({
      success: true,
      data: { requestId: ID, status: 'rejected' },
    });
    await reject().expect(200);
    expect(publishRelationshipChange).toHaveBeenCalledTimes(1);
    expect(publishRelationshipChange).toHaveBeenCalledWith(A);
    expect(repository.transitionRequest).toHaveBeenCalledTimes(1);
    expect(edges.size).toBe(0);
    expect(notifications).toHaveLength(0);
    expect(events.indexOf('pair-lock')).toBeLessThan(
      events.indexOf('request-lock'),
    );
    expect(events.indexOf('request-lock')).toBeLessThan(
      events.indexOf('transition'),
    );
  });
  it.each<FriendRequestStatus>(['accepted', 'cancelled'])(
    'cannot reject %s history',
    async (status) => {
      records.set(ID, { ...(records.get(ID) as FriendRequestRecord), status });
      await reject().expect(409);
      expect(records.get(ID)?.status).toBe(status);
      expect(repository.transitionRequest).not.toHaveBeenCalled();
    },
  );
  it('removes both directions and allows retries by either side without notifications', async () => {
    records.set(ID, {
      ...(records.get(ID) as FriendRequestRecord),
      status: 'accepted',
    });
    edges.add(edge(A, B));
    edges.add(edge(B, A));
    const result = await unfriend().expect(200);
    expect(result.body).toEqual({
      success: true,
      data: { userId: B, relationship: 'none' },
    });
    await unfriend(B, A).expect(200);
    expect(publishRelationshipChange).toHaveBeenCalledTimes(1);
    expect(publishRelationshipChange).toHaveBeenCalledWith(B);
    expect(edges.size).toBe(0);
    expect(notifications).toHaveLength(0);
    expect(events.indexOf('pair-lock')).toBeLessThan(
      events.indexOf('delete-pair'),
    );
  });
  it('blocks resend until exactly 24 hours after rejection, then creates a fresh lifecycle', async () => {
    await reject().expect(200);
    jest.setSystemTime(new Date(NOW.getTime() + DAY - 1));
    await send().expect(409);
    expect(repository.insertRequest).not.toHaveBeenCalled();
    jest.setSystemTime(new Date(NOW.getTime() + DAY));
    const fresh = await send().expect(201);
    expect((fresh.body as { data: { id: string } }).data.id).not.toBe(ID);
    expect(records.get(ID)?.status).toBe('rejected');
    await accept((fresh.body as { data: { id: string } }).data.id).expect(200);
    expect(edges.size).toBe(2);
    expect(notifications.map((n) => n.type)).toEqual([
      'friend_request_received',
      'friend_request_accepted',
    ]);
  });
  it('allows the rejecting user to invite in the opposite direction immediately', async () => {
    await reject().expect(200);
    await send(B, A).expect(201);
    expect(notifications).toHaveLength(1);
  });
  it('does not apply rejection cooldown to cancellation and deduplicates outgoing send retry', async () => {
    await action('delete', `/friends/requests/${ID}`, A).expect(200);
    await action('delete', `/friends/requests/${ID}`, A).expect(200);
    const fresh = await send().expect(201);
    const retry = await send().expect(201);
    expect((retry.body as { data: { id: string } }).data.id).toBe(
      (fresh.body as { data: { id: string } }).data.id,
    );
    expect((fresh.body as { data: { id: string } }).data.id).not.toBe(ID);
    expect(notifications).toHaveLength(1);
  });
  it('does not restore friendship through an old accepted request; a fresh invitation can restore it', async () => {
    await accept().expect(200);
    await accept().expect(200);
    expect(notifications).toHaveLength(1);
    await unfriend().expect(200);
    await accept().expect(409);
    expect(edges.size).toBe(0);
    const fresh = await send().expect(201);
    await accept((fresh.body as { data: { id: string } }).data.id).expect(200);
    expect(edges.size).toBe(2);
    expect(records.get(ID)?.status).toBe('accepted');
    expect(
      new Set(notifications.map((n) => `${n.type}:${n.deduplicationKey}`)).size,
    ).toBe(3);
  });
  it('refuses acceptance of a rejected request from a stale screen', async () => {
    await reject().expect(200);
    await accept().expect(409);
    expect(edges.size).toBe(0);
    expect(notifications).toHaveLength(0);
  });
});
