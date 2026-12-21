import { ServiceUnavailableException } from '@nestjs/common';
import request from 'supertest';
import { VerificationCodeRepository } from '../src/modules/auth/repositories/verification-code.repository';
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
  let codes: VerificationCodeRepository;
  let deliver: jest.SpiedFunction<MailService['sendVerificationCode']>;
  let reserve: jest.SpiedFunction<VerificationCodeRepository['reserve']>;
  let activate: jest.SpiedFunction<VerificationCodeRepository['activate']>;
  let consume: jest.SpiedFunction<VerificationCodeRepository['consume']>;
  const pending = new Map<string, string>();
  const endpoint = '/auth/verify-email';
  const send = (actor = ACTOR_A) =>
    request(instance.app.getHttpServer())
      .post(`${endpoint}/request`)
      .set('Authorization', `Bearer ${tokens[actor]}`);
  const confirm = (code: string, actor = ACTOR_A) =>
    request(instance.app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${tokens[actor]}`)
      .send({ code });

  beforeAll(async () => {
    db = await createFullDatabase();
    instance = await createFullApp(db);
    tokens = await createActors(instance, db);
    mail = instance.module.get(MailService);
    codes = instance.module.get(VerificationCodeRepository);
  });

  beforeEach(async () => {
    pending.clear();
    await db.client`UPDATE users SET is_email_verified=false`;
    await db.client`UPDATE users SET email='Alice@example.test' WHERE id=${ACTOR_A}`;
    jest.spyOn(mail, 'assertConfigured').mockImplementation(() => undefined);
    deliver = jest.spyOn(mail, 'sendVerificationCode').mockResolvedValue({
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

  it('requires a session and rejects recipient overrides and malformed codes', async () => {
    const client = request(instance.app.getHttpServer());
    await client.post(`${endpoint}/request`).expect(401);
    await client.post(endpoint).send({ code: '123456' }).expect(401);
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
    expect(input.code).toMatch(/^\d{6}$/);
    expect(input.expiresInMinutes).toBe(10);
    expect(pending.get(ACTOR_A)).toMatch(/^[\da-f]{64}$/);
    await confirm(input.code, ACTOR_B).expect(400);
    await confirm(input.code === '000000' ? '000001' : '000000').expect(400);
    await confirm(input.code).expect(200, {
      success: true,
      data: { isEmailVerified: true },
    });
    await confirm(input.code).expect(400);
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

  it('returns the remaining cooldown without dispatching or replacing a code', async () => {
    reserve.mockResolvedValueOnce(35);
    await send().expect(200, {
      success: true,
      data: { status: 'cooldown', retryAfterSeconds: 35 },
    });
    expect(deliver).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
  });

  it('never activates an undelivered code or reports an email failure as success', async () => {
    deliver.mockRejectedValueOnce(new ServiceUnavailableException());
    await send().expect(503);
    expect(activate).not.toHaveBeenCalled();
  });

  it('cannot verify a different address after the account changes', async () => {
    await send().expect(200);
    const [input] = deliver.mock.calls[0];
    await db.client`UPDATE users SET email='changed@example.test' WHERE id=${ACTOR_A}`;
    await confirm(input.code).expect(409);
    const [user] =
      await db.client`SELECT is_email_verified FROM users WHERE id=${ACTOR_A}`;
    expect(user.is_email_verified).toBe(false);
  });
});
