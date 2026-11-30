import request from 'supertest';
import {
  createFullDatabase,
  FULL_PG_ENABLED,
  type FullDatabase,
} from './support/full-postgres';
import { createFullApp, FIXTURE_PASSWORD } from './support/full-app';

(FULL_PG_ENABLED ? describe : describe.skip)(
  'Full-schema isolated HTTP infrastructure',
  () => {
    let database: FullDatabase;
    let instance: Awaited<ReturnType<typeof createFullApp>>;
    beforeAll(async () => {
      database = await createFullDatabase();
      instance = await createFullApp(database);
    });
    afterAll(async () => {
      try {
        if (instance) await instance.app.close();
      } finally {
        if (database) await database.close();
      }
    });
    it('HTTP agent retains refresh cookie across login, refresh rotation and bearer me', async () => {
      const agent = request.agent(instance.app.getHttpServer());
      await agent
        .post('/auth/regis')
        .send({
          email: 'roundtrip@example.test',
          fullName: 'Cookie Roundtrip',
          password: FIXTURE_PASSWORD,
        })
        .expect(201);
      const login = await agent
        .post('/auth/login')
        .set('Origin', 'http://localhost:4318')
        .send({ email: 'roundtrip@example.test', password: FIXTURE_PASSWORD })
        .expect(200);
      expect(login.headers['set-cookie']).toEqual(
        expect.arrayContaining([expect.stringMatching(/HttpOnly/)]),
      );
      const refresh = await agent
        .post('/auth/refresh')
        .set('Origin', 'http://localhost:4318')
        .expect(200);
      const token = (refresh.body as { data: { accessToken: string } }).data
        .accessToken;
      await agent
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await agent
        .post('/auth/refresh')
        .set('Origin', 'http://localhost:4318')
        .expect(200);
      await agent
        .post('/auth/refresh')
        .set('Origin', 'https://untrusted.example')
        .expect(403);
      await agent
        .post('/auth/logout')
        .set('Origin', 'http://localhost:4318')
        .expect(200);
      await agent
        .post('/auth/refresh')
        .set('Origin', 'http://localhost:4318')
        .expect(401);
    });
    it('uses actual local registration/login/token guards and full baseline schema', async () => {
      const registration = await request(instance.app.getHttpServer())
        .post('/auth/regis')
        .send({
          email: 'full-qa@example.test',
          fullName: 'Local QA',
          password: FIXTURE_PASSWORD,
        })
        .expect(201);
      expect(registration.body).toMatchObject({
        success: true,
        data: { user: { fullName: 'Local QA' } },
      });
      const login = await request(instance.app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'full-qa@example.test', password: FIXTURE_PASSWORD })
        .expect(200);
      const body = login.body as { data: { accessToken: string } };
      await request(instance.app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${body.data.accessToken}`)
        .expect(200);
      await request(instance.app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', 'Bearer forged')
        .expect(401);
      const [row] = await database.client<
        { count: number }[]
      >`SELECT count(*)::int AS count FROM users WHERE email='full-qa@example.test'`;
      expect(row.count).toBe(1);
    });
  },
);
