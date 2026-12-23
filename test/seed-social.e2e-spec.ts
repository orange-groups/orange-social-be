import { seedSocial } from './seed/seed-social';
import { createFullDatabase, FULL_PG_ENABLED } from './support/full-postgres';

const suite = FULL_PG_ENABLED ? describe : describe.skip;

suite('Demo data seed', () => {
  it('adds five reciprocal friendships once and preserves pre-existing records', async () => {
    const db = await createFullDatabase();
    try {
      const sql = db.client;
      const [owner, peer] = await sql<{ id: string }[]>`
        INSERT INTO users (full_name, username, email, password_hash) VALUES
        ('Owner','owner','owner@example.test','disabled'),
        ('Peer','peer','peer@example.test','disabled') RETURNING id`;
      await sql`INSERT INTO friendships(user_id, friend_id) VALUES (${owner.id},${peer.id}),(${peer.id},${owner.id})`;
      const first = await seedSocial(sql, 'Owner@example.test');
      expect(first).toMatchObject({
        created: true,
        users: 20,
        posts: 60,
        friendsBefore: 1,
        friendsAfter: 6,
        friendsFeedPosts: 15,
      });
      const retry = await seedSocial(sql, 'owner@example.test');
      expect(retry).toEqual({ ...first, created: false, friendsBefore: 6 });
      expect(
        await sql`SELECT count(DISTINCT content)::int AS n FROM posts WHERE privacy='public'`,
      ).toMatchObject([{ n: 60 }]);
      expect(
        await sql`SELECT friend_id FROM friendships WHERE user_id=${peer.id}`,
      ).toMatchObject([{ friend_id: owner.id }]);
      expect(await sql`SELECT id FROM users`).toHaveLength(22);
    } finally {
      await db.close();
    }
  }, 30000);
});
