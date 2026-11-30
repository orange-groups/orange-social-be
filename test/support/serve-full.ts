import { createFixtureCloud } from './fixture-cloud';
import { AuthService } from '../../src/modules/auth/auth.service';
import { createFullDatabase } from './full-postgres';
import { createFullApp, FIXTURE_PASSWORD, LOCAL_CONFIG } from './full-app';

async function main() {
  const db = await createFullDatabase();
  let instance: Awaited<ReturnType<typeof createFullApp>> | undefined;
  try {
    const cloud = createFixtureCloud();
    instance = await createFullApp(db, { cloud: cloud.provider });
    const auth = instance.module.get(AuthService);
    const fixtures: { id: string; email: string }[] = [];
    for (const name of ['alice', 'bob', 'carol']) {
      const result = await auth.register({
        email: `${name}@example.test`,
        fullName: `QA ${name}`,
        password: FIXTURE_PASSWORD,
      });
      fixtures.push({ id: result.user.id, email: result.user.email });
    }
    await db.client`INSERT INTO friendships(user_id,friend_id) VALUES (${fixtures[0].id},${fixtures[1].id}),(${fixtures[1].id},${fixtures[0].id})`;
    await instance.app.listen(4330, '127.0.0.1');
    console.log(
      JSON.stringify(
        {
          url: 'http://localhost:4330',
          frontend: LOCAL_CONFIG.FRONTEND_URL,
          schema: db.namespace,
          password: FIXTURE_PASSWORD,
          users: fixtures,
          note: 'Actual Nest/auth/PG and production decode validation. Cloudinary replaced by in-memory original byte storage; no provider calls or production Cloudinary verification. Stop with SIGINT/SIGTERM to drop this schema.',
        },
        null,
        2,
      ),
    );
    let closing = false;
    const stop = async () => {
      if (closing) return;
      closing = true;
      try {
        await instance?.app.close();
      } finally {
        await db.close();
      }
    };
    process.once('SIGINT', () => {
      void stop().then(() => process.exit(0));
    });
    process.once('SIGTERM', () => {
      void stop().then(() => process.exit(0));
    });
  } catch (error) {
    try {
      await instance?.app.close();
    } finally {
      await db.close();
    }
    throw error;
  }
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
