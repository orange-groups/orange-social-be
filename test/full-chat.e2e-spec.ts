import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
// Reuse installed frontend client; no dependency or lockfile mutation.
import {
  io,
  type Socket,
} from '../../orange-social-ui/node_modules/socket.io-client';
import {
  createFullDatabase,
  FULL_PG_ENABLED,
  type FullDatabase,
} from './support/full-postgres';
import { createFullApp, LOCAL_CONFIG } from './support/full-app';
import {
  ACTOR_A as A,
  ACTOR_B as B,
  ACTOR_C as C,
  createActors,
} from './support/full-actors';
import { ChatService } from '../src/modules/chat/chat.service';
import { FriendsService } from '../src/modules/friends/friends.service';
type Message = {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  sequence: number;
  createdAt: string;
};
(FULL_PG_ENABLED ? describe : describe.skip)(
  'G6 actual HTTP/PG and Socket.IO chat acceptance',
  () => {
    let db: FullDatabase,
      instance: Awaited<ReturnType<typeof createFullApp>>,
      tokens: Record<string, string>,
      url: string;
    const sockets: Socket[] = [];
    beforeAll(async () => {
      db = await createFullDatabase();
      instance = await createFullApp(db);
      tokens = await createActors(instance, db);
      await instance.app.listen(0, '127.0.0.1');
      url = await instance.app.getUrl();
    });
    afterAll(async () => {
      try {
        if (instance) await instance.app.close();
      } finally {
        if (db) await db.close();
      }
    });
    beforeEach(async () => {
      await db.client`TRUNCATE chat_conversations,friendships,user_blocks CASCADE`;
      await db.client`UPDATE users SET deleted_at=null,token_version=0`;
      await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${A},${B}),(${B},${A})`;
    });
    afterEach(() => {
      sockets.splice(0).forEach((socket) => socket.disconnect());
    });
    const call = (method: 'get' | 'post', path: string, actor = A) =>
      request(instance.app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${tokens[actor]}`);
    async function send(
      actor = A,
      receiverId = B,
      requestId: string = randomUUID(),
      content = 'hello from sender',
    ) {
      const r = await call('post', '/chat/messages', actor)
        .send({ receiverId, requestId, content })
        .expect(201);
      const message = (r.body as { data: Message }).data;
      expect(message.createdAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      );
      return message;
    }
    function connect(token: string, origin = LOCAL_CONFIG.FRONTEND_URL) {
      const socket = io(`${url}/chat`, {
        transports: ['websocket'],
        reconnection: false,
        auth: { token },
        extraHeaders: { Origin: origin },
        timeout: 1500,
      });
      sockets.push(socket);
      return new Promise<Socket>((resolve, reject) => {
        socket.once('connect', () => resolve(socket));
        socket.once('connect_error', reject);
      });
    }
    function event<T>(socket: Socket, name: string) {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(Error(`Missing socket event ${name}`)),
          2000,
        );
        socket.once(name, (value: T) => {
          clearTimeout(timer);
          resolve(value);
        });
      });
    }
    function ack<T>(socket: Socket, name: string, payload: unknown) {
      return new Promise<T>((resolve, reject) =>
        socket
          .timeout(1500)
          .emit(name, payload, (error: Error | null, value: T) =>
            error ? reject(error) : resolve(value),
          ),
      );
    }
    it('signals the peer without revealing a reason when unfriended', async () => {
      const peer = io(url, {
        path: '/notifications/socket.io',
        transports: ['websocket'],
        auth: { accessToken: tokens[B] },
        extraHeaders: { Origin: LOCAL_CONFIG.FRONTEND_URL },
        reconnection: false,
      });
      sockets.push(peer);
      await event<void>(peer, 'connect');
      const changed = event<unknown>(peer, 'friends:changed');
      await instance.module.get(FriendsService).removeFriend(A, B);
      expect(await changed).toBeUndefined();
      const response = await call('get', `/chat/with/${A}`, B).expect(200);
      expect(response.body).toMatchObject({ data: { canSend: false } });
    });
    it('deduplicates HTTP retries after a real socket send', async () => {
      const sender = await connect(tokens[A]);
      const peer = await connect(tokens[B]);
      const changed = event<void>(peer, 'chat:changed');
      const requestId = randomUUID();
      const content = 'socket retry';
      const message = await ack<Message>(sender, 'chat:send', {
        receiverId: B,
        content,
        requestId,
      });
      await changed;
      expect(message).toMatchObject({ id: requestId, senderId: A, content });
      const retry = await send(A, B, requestId, content);
      expect(retry).toEqual(message);
      expect(await db.client`SELECT id FROM chat_messages`).toHaveLength(1);
    });
    it('opening never creates empty conversations; validates membership/identity and blocks nonfriends/self', async () => {
      expect(
        (await call('get', `/chat/with/${B}`).expect(200)).body,
      ).toMatchObject({ data: { conversation: null, canSend: true } });
      expect(await db.client`SELECT id FROM chat_conversations`).toHaveLength(
        0,
      );
      await call('post', '/chat/messages', C)
        .send({ receiverId: A, requestId: randomUUID(), content: 'outsider' })
        .expect(403);
      await call('post', '/chat/messages')
        .send({ receiverId: A, requestId: randomUUID(), content: 'self' })
        .expect(400);
      await call('post', '/chat/messages')
        .send({
          receiverId: B,
          requestId: randomUUID(),
          content: ' ',
          senderId: C,
        })
        .expect(400);
      await request(instance.app.getHttpServer())
        .get('/chat/conversations')
        .expect(401);
    });
    it('lost acknowledgement retry returns one message/unread, changed request conflicts and outsiders see no history/read', async () => {
      const id = randomUUID(),
        message = await send(A, B, id),
        retry = await send(A, B, id);
      expect(retry).toEqual(message);
      await call('post', '/chat/messages')
        .send({ receiverId: B, requestId: id, content: 'changed' })
        .expect(409);
      const list = await call('get', '/chat/conversations', B).expect(200);
      expect(list.body).toMatchObject({
        data: {
          items: [
            {
              id: message.conversationId,
              unreadCount: 1,
              latestMessage: { id },
            },
          ],
        },
      });
      for (const path of [
        `/chat/conversations/${message.conversationId}/messages`,
      ])
        await call('get', path, C).expect(404);
      await call(
        'post',
        `/chat/conversations/${message.conversationId}/read`,
        C,
      )
        .send({ messageId: id })
        .expect(404);
      expect(await db.client`SELECT id FROM chat_messages`).toHaveLength(1);
    });
    it('serializes concurrent messages into contiguous sequence and pages/reconnects without duplicate gaps', async () => {
      const service = instance.module.get(ChatService);
      const result = await db.race(
        'SELECT id FROM users ORDER BY id FOR NO KEY UPDATE',
        [
          () =>
            service.send(A, {
              receiverId: B,
              requestId: randomUUID(),
              content: 'first',
            }),
          () =>
            service.send(B, {
              receiverId: A,
              requestId: randomUUID(),
              content: 'second',
            }),
        ],
      );
      expect(result.every((r) => r.status === 'fulfilled')).toBe(true);
      const all = await db.client<
        { id: string; conversation_id: string; sequence: number }[]
      >`SELECT id,conversation_id,sequence FROM chat_messages ORDER BY sequence`;
      expect(all.map((m) => m.sequence)).toEqual([1, 2]);
      const third = await send();
      expect(third.sequence).toBe(3);
      const page = await call(
        'get',
        `/chat/conversations/${third.conversationId}/messages?limit=2`,
        B,
      ).expect(200);
      expect(
        (page.body as { data: { items: Message[] } }).data.items.every((item) =>
          /^\d{4}-\d{2}-\d{2}T.*Z$/.test(item.createdAt),
        ),
      ).toBe(true);
      expect(page.body).toMatchObject({
        data: {
          items: [{ sequence: 2 }, { sequence: 3 }],
          hasMore: true,
          nextCursor: all[1].id,
        },
      });
      const older = await call(
        'get',
        `/chat/conversations/${third.conversationId}/messages?cursor=${all[1].id}`,
        B,
      ).expect(200);
      expect(older.body).toMatchObject({
        data: { items: [{ sequence: 1 }], hasMore: false },
      });
      const newer = await call(
        'get',
        `/chat/conversations/${third.conversationId}/messages?after=${all[0].id}&limit=1`,
        B,
      ).expect(200);
      expect(newer.body).toMatchObject({
        data: {
          items: [{ sequence: 2 }],
          hasMore: true,
          nextCursor: all[1].id,
        },
      });
      await call(
        'get',
        `/chat/conversations/${third.conversationId}/messages?after=${all[0].id}&cursor=${all[1].id}`,
      ).expect(400);
    });
    it('concurrent read markers remain monotonic, exclude own messages from unread, and reject wrong conversation anchor', async () => {
      const first = await send(),
        second = await send(),
        third = await send();
      const service = instance.module.get(ChatService);
      const results = await db.race(
        `SELECT id FROM chat_conversations WHERE id='${third.conversationId}' FOR UPDATE`,
        [
          () => service.read(B, third.conversationId, third.id),
          () => service.read(B, third.conversationId, first.id),
        ],
      );
      expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
      const list = await call('get', '/chat/conversations', B).expect(200);
      expect(list.body).toMatchObject({
        data: { items: [{ lastReadMessageId: third.id, unreadCount: 0 }] },
      });
      await call('post', `/chat/conversations/${third.conversationId}/read`, B)
        .send({ messageId: randomUUID() })
        .expect(400);
      expect(second.sequence).toBe(2);
    });
    it('serializes unfriend versus send, preserves old history, rejects new sends and allows exact old retry', async () => {
      const old = await send();
      const service = instance.module.get(ChatService);
      const results = await db.race(
        'SELECT id FROM users ORDER BY id FOR NO KEY UPDATE',
        [
          () => instance.module.get(FriendsService).removeFriend(A, B),
          () =>
            service.send(A, {
              receiverId: B,
              requestId: randomUUID(),
              content: 'race',
            }),
        ],
      );
      expect(results[0].status).toBe('fulfilled');
      await call('post', '/chat/messages')
        .send({ receiverId: B, requestId: randomUUID(), content: 'after' })
        .expect(403);
      expect((await send(A, B, old.id)).id).toBe(old.id);
      await call(
        'get',
        `/chat/conversations/${old.conversationId}/messages`,
        B,
      ).expect(200);
      expect(
        (await call('get', `/chat/with/${A}`, B).expect(200)).body,
      ).toMatchObject({
        data: { canSend: false, conversation: { canSend: false } },
      });
    });
    it('authenticates actual WebSocket clients, broadcasts only member change/typing and reports friend presence', async () => {
      const a = await connect(tokens[A]),
        b = await connect(tokens[B]),
        c = await connect(tokens[C]);
      const presence = await ack<{ userId: string; online: boolean }>(
        a,
        'chat:presence',
        { userId: B },
      );
      expect(presence).toEqual({ userId: B, online: true });
      let outsiderEvents = 0;
      c.on('chat:changed', () => outsiderEvents++);
      c.on('chat:typing', () => outsiderEvents++);
      const typing = event<{
        userId: string;
        isTyping: boolean;
        expiresAt: string;
      }>(b, 'chat:typing');
      await ack(a, 'chat:typing', { receiverId: B, isTyping: true });
      const value = await typing;
      expect(value.userId).toBe(A);
      expect(value.isTyping).toBe(true);
      expect(Date.parse(value.expiresAt)).toBeGreaterThan(Date.now());
      const changed = event(b, 'chat:changed');
      await send();
      await changed;
      expect(outsiderEvents).toBe(0);
      await assertRejects(connect('forged'));
      await assertRejects(connect(tokens[A], 'https://wrong.example'));
    });
    it('revokes presence, typing and delivery on sockets that predate a block', async () => {
      const socket = await connect(tokens[B]);
      await request(instance.app.getHttpServer())
        .put(`/blocks/${B}`)
        .set('Authorization', `Bearer ${tokens[A]}`)
        .expect(200);
      for (const [name, payload] of [
        ['chat:presence', { userId: A }],
        ['chat:typing', { receiverId: A, isTyping: true }],
        [
          'chat:send',
          { receiverId: A, requestId: randomUUID(), content: 'test' },
        ],
      ] as const) {
        const rejected = event(socket, 'exception');
        socket.emit(name, payload);
        expect(await rejected).toMatchObject({ message: 'FORBIDDEN' });
      }
      expect(await db.client`SELECT id FROM chat_messages`).toHaveLength(0);
    });
    it('shares repeat limits between HTTP and socket sends, preserving legitimate retries', async () => {
      const socket = await connect(tokens[A]);
      const first = randomUUID();
      await send(A, B, first, 'hello');
      for (let i = 0; i < 4; i++) await send(A, B, randomUUID(), 'HELLO');
      await send(A, B, first, 'hello');
      const rejected = event(socket, 'exception');
      socket.emit('chat:send', {
        receiverId: B,
        requestId: randomUUID(),
        content: 'hello',
      });
      expect(await rejected).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
      await call('post', '/chat/messages')
        .send({ receiverId: B, requestId: randomUUID(), content: 'hello' })
        .expect(429);
      expect(await db.client`SELECT id FROM chat_messages`).toHaveLength(5);
      await send(B, A, randomUUID(), 'hello');
    });
    it('expires connected token and rechecks revocation on each socket event', async () => {
      const signed = await instance.module.get(JwtService).signAsync(
        {
          sub: A,
          email: 'Alice@example.test',
          username: 'Alice',
          tokenVersion: 0,
        },
        { secret: LOCAL_CONFIG.JWT_ACCESS_SECRET, expiresIn: 2 },
      );
      const expiring = await connect(signed);
      await event(expiring, 'disconnect');
      expect(expiring.connected).toBe(false);
      const revoked = await connect(tokens[A]);
      const disconnected = event(revoked, 'disconnect');
      await db.client`UPDATE users SET token_version=1 WHERE id=${A}`;
      revoked.emit('chat:presence', { userId: B });
      await disconnected;
      expect(revoked.connected).toBe(false);
    });
  },
);
async function assertRejects(promise: Promise<unknown>) {
  await expect(promise).rejects.toBeInstanceOf(Error);
}
