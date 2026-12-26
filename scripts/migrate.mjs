import { readdirSync, readFileSync } from 'node:fs';
import postgres from 'postgres';

// Sentinel objects for the migrations that predate the schema_migrations
// ledger. They are only consulted the first time the ledger is created, so a
// database migrated by hand is not replayed and a fresh database still gets
// every file. New migrations need no entry here.
const BASELINE_SENTINELS = {
  '0001_post_comment_revisions.sql': { column: ['posts', 'revision'] },
  '0002_saved_posts.sql': { table: 'saved_posts' },
  '0003_media_assets.sql': { table: 'media_assets' },
  '0004_chat.sql': { table: 'chat_conversations' },
  '0005_stories.sql': { column: ['stories', 'create_fingerprint'] },
  '0006_recommendations.sql': { table: 'feed_hidden_posts' },
  '0007_user_blocks.sql': { table: 'user_blocks' },
  '0008_block_relationships.sql': {
    column: ['user_blocks', 'prior_relationships'],
  },
  '0009_reaction_types.sql': { enumValue: ['reaction_type', 'haha'] },
};

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL environment variable is not set.');
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1, connect_timeout: 15 });
const dir = new URL('../migrations/', import.meta.url);

async function sentinelExists(sentinel) {
  if (!sentinel) return false;
  if (sentinel.table) {
    const [row] = await sql`
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = ${sentinel.table}
    `;
    return Boolean(row);
  }
  if (sentinel.column) {
    const [table, column] = sentinel.column;
    const [row] = await sql`
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = ${table} AND column_name = ${column}
    `;
    return Boolean(row);
  }
  const [type, label] = sentinel.enumValue;
  const [row] = await sql`
    SELECT 1 FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = ${type} AND e.enumlabel = ${label}
  `;
  return Boolean(row);
}

try {
  const [ledger] = await sql`
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'schema_migrations'
  `;
  const isBootstrap = !ledger;
  if (isBootstrap)
    await sql`
      CREATE TABLE schema_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `;

  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  if (files.length === 0) throw new Error('No migration files found.');
  // The name is embedded in raw SQL below, so keep it to a safe charset.
  for (const file of files)
    if (!/^[0-9A-Za-z_.-]+$/.test(file))
      throw new Error(`Unsupported migration file name: ${file}`);

  if (isBootstrap) {
    for (const file of files) {
      if (!(await sentinelExists(BASELINE_SENTINELS[file]))) continue;
      await sql`INSERT INTO schema_migrations(filename) VALUES (${file})
                ON CONFLICT DO NOTHING`;
      console.log(`Adopted existing migration: ${file}`);
    }
  }

  const applied = new Set(
    (await sql`SELECT filename FROM schema_migrations`).map(
      (row) => row.filename,
    ),
  );
  const pending = files.filter((file) => !applied.has(file));
  if (pending.length === 0) console.log('No pending migrations.');

  for (const file of pending) {
    const statement = readFileSync(new URL(file, dir), 'utf8');
    // One implicit transaction per file: the ledger row only lands if every
    // statement in the file succeeded.
    await sql.unsafe(
      `${statement}\nINSERT INTO schema_migrations(filename) VALUES ('${file}');`,
    );
    console.log(`Applied migration: ${file}`);
  }

  const blockColumns = await sql`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_blocks'
    ORDER BY ordinal_position
  `;
  const reactionTypes = await sql`
    SELECT e.enumlabel
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'reaction_type'
    ORDER BY e.enumsortorder
  `;

  console.log(
    'Verified user_blocks columns:',
    blockColumns.map((row) => row.column_name),
  );
  console.log(
    'Verified reaction_type values:',
    reactionTypes.map((row) => row.enumlabel),
  );
} catch (error) {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? error.code
      : undefined;
  const message = error instanceof Error ? error.message : String(error);
  console.error('Migration failed:', code || message);
  process.exitCode = 1;
} finally {
  await sql.end().catch(() => {});
}
