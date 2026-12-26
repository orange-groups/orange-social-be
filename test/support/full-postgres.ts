import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { DrizzleService } from '../../src/database/drizzle.service';
import * as schema from '../../src/database/schema';

export const FULL_PG_ENABLED = Boolean(process.env.FULL_TEST_PG_URL);

/** Own schema only. Never reads project configuration or DATABASE_URL. */
export async function createFullDatabase() {
  const url = process.env.FULL_TEST_PG_URL;
  if (!url)
    throw new Error('FULL_TEST_PG_URL is required for isolated DB tests.');
  const parsed = new URL(url);
  if (
    parsed.hostname !== '127.0.0.1' ||
    parsed.port !== '54937' ||
    parsed.pathname !== '/postgres'
  ) {
    throw new Error(
      'Only the dedicated temporary localhost:54937/postgres cluster is allowed.',
    );
  }
  const namespace = `full_qa_${randomUUID().replaceAll('-', '')}`;
  const admin = postgres(url, {
    max: 1,
    prepare: false,
    onnotice: () => undefined,
  });
  await admin.unsafe(`CREATE SCHEMA "${namespace}"`);
  const client = postgres(url, {
    max: 12,
    prepare: false,
    onnotice: () => undefined,
    connection: {
      search_path: namespace,
      application_name: namespace,
      statement_timeout: 8000,
    },
  });
  async function close() {
    try {
      await client.end();
    } finally {
      try {
        await admin.unsafe(`DROP SCHEMA IF EXISTS "${namespace}" CASCADE`);
      } finally {
        await admin.end();
      }
    }
  }
  async function applySql(path: string) {
    const script = await readFile(path, 'utf8');
    if (
      /\bpublic\s*\.|"public"\s*\.|\b(?:create|drop)\s+(?:database|schema)\b|\bset\s+search_path\b/i.test(
        script,
      )
    ) {
      throw new Error(`Migration escapes isolated search_path: ${path}`);
    }
    await client.unsafe(script);
  }
  try {
    await applySql(resolve(__dirname, '../fixtures/full-baseline.sql'));
    const migrationDir = resolve(__dirname, '../../migrations');
    const migrations = await readdir(migrationDir).catch(() => [] as string[]);
    for (const migration of migrations
      .filter((name) => name.endsWith('.sql') && !name.startsWith('0000'))
      .sort()) {
      await applySql(resolve(migrationDir, migration));
    }
  } catch (error) {
    await close();
    throw error;
  }
  const provider = {
    db: drizzle(client, { schema }),
  } as unknown as DrizzleService;

  // Competing operations in a race rarely return the same shape, so the
  // results are settled as `unknown`; callers narrow on `status` first.
  async function race(lockSql: string, operations: (() => Promise<unknown>)[]) {
    let release: () => void = () => undefined;
    let ready: () => void = () => undefined;
    const locked = new Promise<void>((done) => {
      ready = done;
    });
    const unlock = new Promise<void>((done) => {
      release = done;
    });
    const blocker = client.begin(async (tx) => {
      await tx.unsafe(lockSql);
      ready();
      await unlock;
    });
    await Promise.race([locked, blocker]);
    const pending = operations.map((work) => work());
    // Attach rejection handlers immediately while the barrier is held.
    const results = Promise.allSettled(pending);
    try {
      const deadline = Date.now() + 4000;
      while (true) {
        const [row] = await client<
          { count: number }[]
        >`SELECT count(*)::int AS count FROM pg_stat_activity WHERE application_name=${namespace} AND wait_event_type='Lock'`;
        if (row.count >= operations.length) break;
        if (Date.now() >= deadline)
          throw new Error(
            'Competing operations did not both reach PostgreSQL locks.',
          );
        await new Promise((done) => setTimeout(done, 10));
      }
    } finally {
      release();
      await blocker;
    }
    return results;
  }
  return { client, provider, namespace, applySql, race, close };
}
export type FullDatabase = Awaited<ReturnType<typeof createFullDatabase>>;
