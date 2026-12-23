import { sql, type SQLWrapper } from 'drizzle-orm';

/** A directed block restricts authenticated reads and interactions both ways. */
export function notBlocked(a: string | SQLWrapper, b: string | SQLWrapper) {
  return sql`NOT EXISTS (
    SELECT 1 FROM user_blocks ub
    WHERE (ub.blocker_id = ${a}::uuid AND ub.blocked_id = ${b}::uuid)
       OR (ub.blocker_id = ${b}::uuid AND ub.blocked_id = ${a}::uuid)
  )`;
}
