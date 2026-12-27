import { AuthService } from '../src/modules/auth/auth.service';
import { AuthSessionService } from '../src/modules/auth/auth-session.service';
import { createFullApp, FIXTURE_PASSWORD } from './support/full-app';
import { createFullDatabase, FULL_PG_ENABLED } from './support/full-postgres';

(FULL_PG_ENABLED ? describe : describe.skip)(
  'independent device sessions',
  () => {
    it('rotates once per cookie, revokes one login, and respects global invalidation', async () => {
      const db = await createFullDatabase();
      const instance = await createFullApp(db);
      try {
        const auth = instance.module.get(AuthService);
        const sessions = instance.module.get(AuthSessionService);
        const email = 'device@example.test';
        const first = await auth.register({
          email,
          fullName: 'Device Test',
          password: FIXTURE_PASSWORD,
        });
        const second = await sessions.login(email, FIXTURE_PASSWORD);
        const a = await sessions.verifyAccessToken(first.accessToken);
        const b = await sessions.verifyAccessToken(second.accessToken);
        expect(a.sid).toBeTruthy();
        expect(a.sid).not.toEqual(b.sid);
        const race = await Promise.allSettled([
          sessions.refresh(first.refreshToken),
          sessions.refresh(first.refreshToken),
        ]);
        expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const win = race.find((r) => r.status === 'fulfilled');
        if (!win) throw new Error('no successful rotation');
        expect(
          (await sessions.verifyAccessToken(win.value.accessToken)).sid,
        ).toEqual(a.sid);
        await sessions.logout(second.refreshToken);
        await expect(
          sessions.verifyAccessToken(second.accessToken),
        ).rejects.toMatchObject({ status: 401 });
        await expect(
          sessions.refresh(second.refreshToken),
        ).rejects.toMatchObject({ status: 401 });
        const next = await sessions.refresh(win.value.refreshToken);
        await db.client`UPDATE users SET token_version = token_version + 1 WHERE id = ${a.sub}`;
        await expect(sessions.refresh(next.refreshToken)).rejects.toMatchObject(
          { status: 401 },
        );
        await expect(
          sessions.verifyAccessToken(next.accessToken),
        ).rejects.toMatchObject({ status: 401 });
      } finally {
        await instance.app.close();
        await db.close();
      }
    }, 30000);
  },
);
