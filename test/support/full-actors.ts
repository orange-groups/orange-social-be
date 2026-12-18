import { AuthService } from '../../src/modules/auth/auth.service';
import type { createFullApp } from './full-app';
import type { FullDatabase } from './full-postgres';
export const ACTOR_A = '00000000-0000-4000-8000-00000000000a';
export const ACTOR_B = '00000000-0000-4000-8000-00000000000b';
export const ACTOR_C = '00000000-0000-4000-8000-00000000000c';
export async function createActors(
  instance: Awaited<ReturnType<typeof createFullApp>>,
  database: FullDatabase,
) {
  const result: Record<string, string> = {};
  for (const [id, name] of [
    [ACTOR_A, 'Alice'],
    [ACTOR_B, 'Bob'],
    [ACTOR_C, 'Carol'],
  ]) {
    await database.client`INSERT INTO users(id,email,username,password_hash,full_name) VALUES (${id},${`${name}@example.test`},${name},'not-used-by-token-tests',${name})`;
    const tokens = await instance.module
      .get(AuthService)
      .issueTokens(id, `${name}@example.test`, name, 0);
    result[id] = tokens.accessToken;
  }
  return result;
}
