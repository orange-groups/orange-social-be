import { sql } from 'drizzle-orm';
import type { DatabaseTransaction } from '../../database/types/transaction';
import { WriteRateException } from '../guards/write-rate.guard';

const RULES = {
  post: { perMinute: 6, repeats: 2, seconds: 30 },
  comment: { perMinute: 20, repeats: 2, seconds: 15 },
  message: { perMinute: 60, repeats: 5, seconds: 10 },
  invitation: { perMinute: 10, repeats: 2, seconds: 60 },
};

// Call after locking the actor and resolving idempotent retries, in the
// transaction that creates the row. Cancelled or soft-deleted rows still count.
export async function checkWriteRate(
  tx: DatabaseTransaction,
  kind: keyof typeof RULES,
  actorId: string,
  value: string | null,
) {
  const rule = RULES[kind];
  const source = {
    post: sql`posts WHERE author_id = ${actorId}::uuid`,
    comment: sql`comments WHERE author_id = ${actorId}::uuid`,
    message: sql`chat_messages WHERE sender_id = ${actorId}::uuid`,
    invitation: sql`friend_requests WHERE sender_id = ${actorId}::uuid`,
  }[kind];
  const repeated =
    kind === 'invitation'
      ? sql`receiver_id = ${value}::uuid`
      : sql`lower(trim(regexp_replace(normalize(content, NFKC), '[[:space:]]+', ' ', 'g')))
          = lower(trim(regexp_replace(normalize(${value}::text, NFKC), '[[:space:]]+', ' ', 'g')))`;
  const recent = await tx.execute<{
    age: number;
    repeated: boolean | null;
  }>(sql`
    SELECT extract(epoch FROM statement_timestamp() - created_at)::float8 AS age,
           ${repeated} AS repeated
    FROM ${source}
    AND created_at > statement_timestamp() - interval '1 minute'
    ORDER BY created_at DESC LIMIT ${rule.perMinute}
  `);
  const last = recent[rule.perMinute - 1];
  const duplicate = recent.filter((r) => r.repeated)[rule.repeats - 1];
  const wait = Math.max(
    last ? 60 - last.age : 0,
    duplicate ? rule.seconds - duplicate.age : 0,
  );
  if (wait > 0) throw new WriteRateException(Math.ceil(wait));
}
