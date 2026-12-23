import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { hashPassword } from '../../src/modules/auth/password-hash';
import { SOCIAL_PROFILES } from './social-profiles';

const DOMAIN = 'orange-social.example.test';
const BIO = 'Tài khoản mẫu · Orange Social';

function shuffled<T>(values: T[]) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

class SeedError extends Error {}

export async function seedSocial(client: postgres.Sql, ownerEmail: string) {
  const people = SOCIAL_PROFILES.map(([name, fullName, texts]) => ({
    id: randomUUID(),
    username: `${name}_os`,
    full_name: fullName,
    email: `${name}@${DOMAIN}`,
    texts,
  }));
  const emails = people.map((person) => person.email);
  // Hash before taking any database locks. No usable demo credentials are stored.
  const users: {
    id: string;
    username: string;
    full_name: string;
    email: string;
    password_hash: string;
    bio: string;
    created_at: string;
    updated_at: string;
  }[] = [];
  for (const { id, username, full_name, email } of people) {
    const created = new Date(
      Date.now() - randomInt(20, 90) * 86_400_000,
    ).toISOString();
    users.push({
      id,
      username,
      full_name,
      email,
      password_hash: await hashPassword(randomBytes(32).toString('base64url')),
      bio: BIO,
      created_at: created,
      updated_at: created,
    });
  }
  const posts = people.flatMap(({ id, texts }) =>
    texts.map((content) => {
      const created = new Date(
        Date.now() - randomInt(10 * 60, 14 * 86_400) * 1000,
      ).toISOString();
      return {
        author_id: id,
        content,
        privacy: 'public',
        created_at: created,
        updated_at: created,
      };
    }),
  );

  return client.begin(async (tx) => {
    await tx`SET LOCAL lock_timeout = '5s'`;
    await tx`SELECT pg_advisory_xact_lock(hashtext('orange-social:demo-v1'))`;
    const [owner] = await tx<{ id: string }[]>`
      SELECT id FROM users WHERE lower(email) = ${ownerEmail.trim().toLowerCase()}
      AND deleted_at IS NULL FOR NO KEY UPDATE`;
    if (!owner) throw new SeedError('Active owner account not found.');
    const existing = await tx<
      { id: string; bio: string; deleted_at: Date | null }[]
    >`
      SELECT id, bio, deleted_at FROM users WHERE lower(email) IN ${tx(emails)}`;
    if (
      existing.length &&
      (existing.length !== 20 ||
        existing.some((row) => row.bio !== BIO || row.deleted_at))
    ) {
      throw new SeedError('Partial seed or email conflict; no changes made.');
    }
    const ids: string[] = existing.length
      ? existing.map((person) => person.id)
      : people.map((person) => person.id);
    if (ids.includes(owner.id))
      throw new SeedError('Owner must be separate from demo profiles.');

    const friendTotal = async () => {
      const [row] = await tx<{ count: number }[]>`
        SELECT count(*)::int AS count FROM friendships WHERE user_id = ${owner.id}`;
      return row.count;
    };
    const before = await friendTotal();
    if (!existing.length) {
      // One random friend from each activity level gives the owner's feed 15 posts.
      const selected: string[] = [1, 2, 3, 4, 5].map(
        (count) =>
          shuffled(people.filter((person) => person.texts.length === count))[0]
            .id,
      );
      const links: { user_id: string; friend_id: string }[] = [];
      function connect(a: string, b: string) {
        links.push({ user_id: a, friend_id: b }, { user_id: b, friend_id: a });
      }
      for (const id of selected) connect(owner.id, id);
      // Pair everyone once, then join a random subset of pairs at free endpoints.
      const order = shuffled(ids);
      for (let i = 0; i < order.length; i += 2) connect(order[i], order[i + 1]);
      for (let i = 1; i < order.length - 1; i += 2) {
        const a = order[i],
          b = order[i + 1];
        if (!selected.includes(a) && !selected.includes(b) && randomInt(2))
          connect(a, b);
      }
      await tx`INSERT INTO users ${tx(users)}`;
      await tx`INSERT INTO posts ${tx(posts)}`;
      await tx`INSERT INTO friendships ${tx(links)}`;
    }

    const rows = await tx<
      {
        full_name: string;
        posts: number;
        friends: number;
        connected: boolean;
        mutual: boolean;
      }[]
    >`
      SELECT u.full_name,
        (SELECT count(*)::int FROM posts p WHERE p.author_id=u.id AND p.deleted_at IS NULL) AS posts,
        count(f.friend_id)::int AS friends, bool_or(f.friend_id=${owner.id}) AS connected,
        bool_and(r.user_id IS NOT NULL) AS mutual
      FROM users u LEFT JOIN friendships f ON f.user_id=u.id
      LEFT JOIN friendships r ON r.user_id=f.friend_id AND r.friend_id=u.id
      WHERE u.id IN ${tx(ids)} GROUP BY u.id ORDER BY u.full_name`;
    const ownerFriends = rows.filter((row) => row.connected);
    const after = await friendTotal();
    const total = rows.reduce((sum, row) => sum + row.posts, 0);
    if (
      rows.length !== 20 ||
      total !== posts.length ||
      ownerFriends.length !== 5 ||
      after !== before + (existing.length ? 0 : 5) ||
      rows.some(
        (row) =>
          !row.mutual ||
          row.friends < 1 ||
          row.friends > 2 ||
          row.posts < 1 ||
          row.posts > 5,
      )
    ) {
      throw new SeedError(
        'Demo counts or reciprocal friendships do not match; no changes made.',
      );
    }
    return {
      created: !existing.length,
      users: rows.length,
      posts: total,
      friendsBefore: before,
      friendsAfter: after,
      addedFriends: ownerFriends.map((row) => row.full_name),
      friendsFeedPosts: ownerFriends.reduce((sum, row) => sum + row.posts, 0),
    };
  });
}

async function main() {
  const { DATABASE_URL: url, SEED_OWNER_EMAIL: email } = process.env;
  if (!url || !email || !process.argv.includes('--apply')) {
    throw new SeedError('Provide DATABASE_URL, SEED_OWNER_EMAIL and --apply.');
  }
  const host = new URL(url).hostname;
  if (
    !['127.0.0.1', 'localhost', '[::1]'].includes(host) &&
    (!host.endsWith('.neon.tech') || !process.argv.includes('--confirm-neon'))
  ) {
    throw new SeedError(
      'Remote seed requires an approved Neon database and --confirm-neon.',
    );
  }
  const client = postgres(url, {
    max: 1,
    prepare: false,
    connect_timeout: 55,
    connection: { statement_timeout: 15000 },
  });
  try {
    console.info(await seedSocial(client, email));
  } finally {
    await client.end({ timeout: 2 });
  }
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(
      error instanceof SeedError
        ? error.message
        : 'Database error. Verify the seed status before retrying.',
    );
    process.exitCode = 1;
  });
}
