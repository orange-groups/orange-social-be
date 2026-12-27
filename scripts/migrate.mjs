import { readFileSync } from 'node:fs';
import postgres from 'postgres';

const MIGRATIONS = [
  '0007_user_blocks.sql',
  '0008_block_relationships.sql',
  '0009_reaction_types.sql',
  '0010_auth_sessions.sql',
  '0011_chat_devices.sql',
];

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL environment variable is not set.');
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1, connect_timeout: 15 });
const dir = new URL('../migrations/', import.meta.url);

try {
  for (const file of MIGRATIONS) {
    const statement = readFileSync(new URL(file, dir), 'utf8');
    await sql.unsafe(statement);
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
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const message = error instanceof Error ? error.message : String(error);
  console.error('Migration failed:', code || message);
  process.exitCode = 1;
} finally {
  await sql.end().catch(() => {});
}
