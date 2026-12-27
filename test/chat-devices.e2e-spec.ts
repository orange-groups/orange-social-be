import { generateKeyPairSync, sign } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/modules/auth/auth.service';
import { AuthSessionService } from '../src/modules/auth/auth-session.service';
import {
  createFullApp,
  FIXTURE_PASSWORD,
  LOCAL_CONFIG,
} from './support/full-app';
import { createFullDatabase, FULL_PG_ENABLED } from './support/full-postgres';

type Challenge = {
  id: string;
  label: string;
  publicKey: string;
  expiresAt: string;
};
(FULL_PG_ENABLED ? describe : describe.skip)('trusted device approval', () => {
  it('requires two active sessions and signed, single-use, unexpired consent', async () => {
    LOCAL_CONFIG.CHAT_DEVICE_PILOT = 'true';
    const db = await createFullDatabase();
    const instance = await createFullApp(db);
    try {
      const http = request(instance.app.getHttpServer());
      const auth = instance.module.get(AuthService);
      const sessions = instance.module.get(AuthSessionService);
      const email = 'trust@example.test';
      const first = await auth.register({
        email,
        fullName: 'Trusted Device',
        password: FIXTURE_PASSWORD,
      });
      const user = first.user.id;
      function device(token: string) {
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        const key = publicKey.export({ format: 'jwk' }).x;
        const bearer = `Bearer ${token}`;
        return {
          list: () => http.get('/chat/devices').set('Authorization', bearer),
          async challenge() {
            const response = await http
              .post('/chat/devices')
              .set('Authorization', bearer)
              .send({ publicKey: key, label: 'Chrome' })
              .expect(201);
            return (response.body as { data: Challenge }).data;
          },
          decide(r: Challenge, action: string, signer = '') {
            const data =
              action === 'revoke'
                ? ['orange-device-v1', action, user, r.id, r.publicKey, signer]
                : [
                    'orange-device-v1',
                    action,
                    user,
                    r.id,
                    r.publicKey,
                    r.label,
                    r.expiresAt,
                    signer,
                  ];
            const signature = sign(
              null,
              Buffer.from(JSON.stringify(data)),
              privateKey,
            ).toString('base64url');
            return http
              .post(`/chat/device-requests/${r.id}/decision`)
              .set('Authorization', bearer)
              .send({ action, signature });
          },
        };
      }
      const a = device(first.accessToken);
      const root = await a.challenge();
      await a.decide(root, 'prove').expect(201);
      const b = device(
        (await sessions.login(email, FIXTURE_PASSWORD)).accessToken,
      );
      const r = await b.challenge();
      await b.decide(r, 'prove').expect(201);
      await b.decide(r, 'approve').expect(403);
      await a
        .decide({ ...r, label: 'Changed' }, 'approve', root.id)
        .expect(403);
      await sessions.refresh(first.refreshToken);
      const results = await Promise.all([
        a.decide(r, 'approve', root.id),
        a.decide(r, 'approve', root.id),
      ]);
      expect(results.map((x) => x.status).sort()).toEqual([201, 409]);
      expect((await b.list()).body).toMatchObject({ data: { current: r.id } });
      const third = await sessions.login(email, FIXTURE_PASSWORD);
      const c = device(third.accessToken);
      const expired = await c.challenge();
      await c.decide(expired, 'prove').expect(201);
      await db.client`UPDATE chat_device_requests SET expires_at=now() WHERE id=${expired.id}`;
      await a.decide(expired, 'approve', root.id).expect(409);
      const rejected = await c.challenge();
      await c.decide(rejected, 'prove').expect(201);
      await a.decide(rejected, 'reject', root.id).expect(201);
      await a.decide(rejected, 'approve', root.id).expect(409);
      const cancelled = await c.challenge();
      await c.decide(cancelled, 'prove').expect(201);
      await c.decide(cancelled, 'cancel').expect(201);
      const lost = await c.challenge();
      await c.decide(lost, 'prove').expect(201);
      await sessions.logout(third.refreshToken);
      await a.decide(lost, 'approve', root.id).expect(409);
      await a.decide(r, 'revoke', root.id).expect(201);
      await b.list().expect(401);
      await http.get('/chat/devices').expect(401);
    } finally {
      delete LOCAL_CONFIG.CHAT_DEVICE_PILOT;
      await instance.app.close();
      await db.close();
    }
  }, 30000);
});
