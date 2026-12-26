import { ServiceUnavailableException } from '@nestjs/common';
import request from 'supertest';
import { VerificationLinkRepository } from '../src/modules/auth/repositories/verification-link.repository';
import { MailService } from '../src/modules/mail/mail.service';
import { ACTOR_A, ACTOR_B, createActors } from './support/full-actors';
import { createFullApp } from './support/full-app';
import {
  createFullDatabase,
  FULL_PG_ENABLED,
  type FullDatabase,
} from './support/full-postgres';

(FULL_PG_ENABLED ? describe : describe.skip)('Email verification', () => {
  let db: FullDatabase;
  let instance: Awaited<ReturnType<typeof createFullApp>>;
  let tokens: Record<string, string>;
  let mail: MailService;
  let codes: VerificationLinkRepository;
  let deliver: jest.SpiedFunction<MailService['sendVerificationLink']>;
  let reserve: jest.SpiedFunction<VerificationLinkRepository['reserve']>;
  let activate: jest.SpiedFunction<VerificationLinkRepository['activate']>;
  let consume: jest.SpiedFunction<VerificationLinkRepository['consume']>;
  const pending = new Map<string, string>();
  const endpoint = '/auth/verify-email';
  const send = (actor = ACTOR_A) =>
    request(instance.app.getHttpServer())
      .post(`${endpoint}/request`)
      .set('Authorization', `Bearer ${tokens[actor]}`);
  const confirm = (token: string) =>
    request(instance.app.getHttpServer()).post(endpoint).send({ token });

  function deliveredToken() {
    const last = deliver.mock.lastCall;
    if (!last) throw new Error('Expected a verification email');
    const url = new URL(last[0].verificationUrl);
    expect(url.pathname).toBe('/verify-email/confirm');
    expect(url.search).toBe('');
    return new URLSearchParams(url.hash.slice(1)).get('token') ?? '';
  }

  beforeAll(async () => {
    db = await createFullDatabase();
    instance = await createFullApp(db);
    tokens = await createActors(instance, db);
    mail = instance.module.get(MailService);
    codes = instance.module.get(VerificationLinkRepository);
  });

  beforeEach(async () => {
    pending.clear();
    await db.client`UPDATE users SET is_email_verified=false`;
    await db.client`UPDATE users SET email='Alice@example.test' WHERE id=${ACTOR_A}`;
    jest.spyOn(mail, 'assertConfigured').mockImplementation(() => undefined);
    deliver = jest.spyOn(mail, 'sendVerificationLink').mockResolvedValue({
      providerMessageId: 'local-only',
    });
    reserve = jest.spyOn(codes, 'reserve').mockResolvedValue(0);
    activate = jest
      .spyOn(codes, 'activate')
      .mockImplementation((id, _, digest) => {
        pending.set(id, digest);
        return Promise.resolve();
      });
    consume = jest.spyOn(codes, 'consume').mockImplementation((id, digest) => {
      return Promise.resolve(pending.get(id) === digest && pending.delete(id));
    });
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    try {
      await instance?.app.close();
    } finally {
      await db?.close();
    }
  });

  it('requires a session to send and rejects recipient overrides and old codes', async () => {
    const client = request(instance.app.getHttpServer());
    await client.post(`${endpoint}/request`).expect(401);
    await client.post(endpoint).send({ code: '123456' }).expect(400);
    await send().send({ email: 'other@example.test' }).expect(400);
    await confirm('12345').expect(400);
    await confirm('a12345').expect(400);
    expect(consume).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });

  it('confirms once for the current account and persists the result in /auth/me', async () => {
    const result = await send().send({}).expect(200);
    expect(result.body).toEqual({
      success: true,
      data: { status: 'sent', retryAfterSeconds: 60 },
    });
    const [input] = deliver.mock.calls[0];
    expect(input.to).toBe('Alice@example.test');
    const token = deliveredToken();
    expect(token).toMatch(new RegExp(`^${ACTOR_A}\\.[a-f0-9]{64}$`));
    expect(input.expiresInMinutes).toBe(10);
    expect(pending.get(ACTOR_A)).toMatch(/^[\da-f]{64}$/);
    await confirm(token.replace(ACTOR_A, ACTOR_B)).expect(400);
    await confirm(
      token.slice(0, -1) + (token.endsWith('0') ? '1' : '0'),
    ).expect(400);
    await confirm(token).expect(200, {
      success: true,
      data: { isEmailVerified: true, userId: ACTOR_A },
    });
    await confirm(token).expect(400);
    for (const actor of [ACTOR_A, ACTOR_B]) {
      const me = await request(instance.app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${tokens[actor]}`)
        .expect(200);
      expect(me.body).toMatchObject({
        data: { isEmailVerified: actor === ACTOR_A },
      });
    }
    await send().expect(200, {
      success: true,
      data: { status: 'verified', retryAfterSeconds: 0 },
    });
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('only accepts the newest link after resending', async () => {
    await send().expect(200);
    const first = deliveredToken();
    await send().expect(200);
    const second = deliveredToken();
    expect(first).not.toBe(second);
    await confirm(first).expect(400);
    await confirm(second).expect(200);
  });

  it('returns the remaining cooldown without dispatching or replacing a link', async () => {
    reserve.mockResolvedValueOnce(35);
    await send().expect(200, {
      success: true,
      data: { status: 'cooldown', retryAfterSeconds: 35 },
    });
    expect(deliver).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
  });

  it('never activates an undelivered link or reports an email failure as success', async () => {
    deliver.mockRejectedValueOnce(new ServiceUnavailableException());
    await send().expect(503);
    expect(activate).not.toHaveBeenCalled();
  });

  it('cannot verify a different address after the account changes', async () => {
    await send().expect(200);
    const token = deliveredToken();
    await db.client`UPDATE users SET email='changed@example.test' WHERE id=${ACTOR_A}`;
    await confirm(token).expect(400);
    const [user] =
      await db.client`SELECT is_email_verified FROM users WHERE id=${ACTOR_A}`;
    expect(user.is_email_verified).toBe(false);
  });
});
