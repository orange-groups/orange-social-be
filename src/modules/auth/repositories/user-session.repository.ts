import { Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';

import { DrizzleService } from '../../../database/drizzle.service';
import { authSessions, users } from '../../../database/schema';

const sessionUserColumns = {
  id: users.id,
  email: users.email,
  username: users.username,
  fullName: users.fullName,
  avatarUrl: users.avatarUrl,
  isEmailVerified: users.isEmailVerified,
  createdAt: users.createdAt,
  passwordHash: users.passwordHash,
  tokenVersion: users.tokenVersion,
  refreshTokenHash: users.refreshTokenHash,
};

export type SessionUserRecord = {
  id: string;
  email: string;
  username: string;
  fullName: string;
  avatarUrl: string | null;
  isEmailVerified: boolean;
  createdAt: Date;
  passwordHash: string;
  tokenVersion: number;
  refreshTokenHash: string | null;
};

/** Database access for login / refresh / logout. Soft-deleted users are ignored. */
@Injectable()
export class UserSessionRepository {
  constructor(private readonly drizzle: DrizzleService) {}

  async findByEmail(email: string): Promise<SessionUserRecord | undefined> {
    const [user] = await this.drizzle.db
      .select(sessionUserColumns)
      .from(users)
      .where(
        and(
          sql`lower(${users.email}) = ${email.trim().toLowerCase()}`,
          isNull(users.deletedAt),
        ),
      )
      .limit(1);
    return user;
  }

  async findById(id: string): Promise<SessionUserRecord | undefined> {
    const [user] = await this.drizzle.db
      .select(sessionUserColumns)
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .limit(1);
    return user;
  }

  async findSession(userId: string, sid: string, version: number) {
    const [row] = await this.drizzle.db
      .select()
      .from(authSessions)
      .where(
        and(
          eq(authSessions.userId, userId),
          eq(authSessions.id, sid),
          eq(authSessions.tokenVersion, version),
          gt(authSessions.expiresAt, sql`now()`),
        ),
      );
    return row;
  }

  async saveSession(
    row: typeof authSessions.$inferInsert,
    previous?: string,
    legacy = false,
  ) {
    return this.drizzle.db.transaction(async (tx) => {
      const [owner] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, row.userId),
            eq(users.tokenVersion, row.tokenVersion),
            isNull(users.deletedAt),
          ),
        )
        .for('update');
      if (!owner) return false;
      if (previous && !legacy) {
        const rotated = await tx
          .update(authSessions)
          .set({
            refreshTokenHash: row.refreshTokenHash,
            expiresAt: row.expiresAt,
          })
          .where(
            and(
              eq(authSessions.id, row.id),
              eq(authSessions.userId, row.userId),
              eq(authSessions.tokenVersion, row.tokenVersion),
              eq(authSessions.refreshTokenHash, previous),
              gt(authSessions.expiresAt, sql`now()`),
            ),
          )
          .returning({ id: authSessions.id });
        return rotated.length === 1;
      }
      if (legacy && previous) {
        const consumed = await tx
          .update(users)
          .set({ refreshTokenHash: null })
          .where(
            and(eq(users.id, row.userId), eq(users.refreshTokenHash, previous)),
          )
          .returning({ id: users.id });
        if (!consumed.length) return false;
      }
      await tx
        .delete(authSessions)
        .where(
          and(
            eq(authSessions.userId, row.userId),
            sql`(${authSessions.expiresAt} <= now() OR ${authSessions.tokenVersion} <> ${row.tokenVersion})`,
          ),
        );
      await tx.insert(authSessions).values(row);
      return true;
    });
  }

  async verifyEmail(id: string, email: string, tokenVersion: number) {
    const result = await this.drizzle.db
      .update(users)
      .set({ isEmailVerified: true, updatedAt: new Date() })
      .where(
        and(
          eq(users.id, id),
          eq(users.email, email),
          eq(users.tokenVersion, tokenVersion),
          eq(users.isEmailVerified, false),
          isNull(users.deletedAt),
        ),
      )
      .returning({ id: users.id });
    return result.length === 1;
  }

  async replacePassword(
    expected: Pick<SessionUserRecord, 'id' | 'passwordHash' | 'tokenVersion'>,
    passwordHash: string,
  ): Promise<boolean> {
    const updated = await this.drizzle.db
      .update(users)
      .set({
        passwordHash,
        tokenVersion: sql`${users.tokenVersion} + 1`,
        refreshTokenHash: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(users.id, expected.id),
          eq(users.passwordHash, expected.passwordHash),
          eq(users.tokenVersion, expected.tokenVersion),
          isNull(users.deletedAt),
        ),
      )
      .returning({ id: users.id });
    return updated.length > 0;
  }

  async revokeSession(id: string, sid: string | undefined, hash: string) {
    if (sid) {
      await this.drizzle.db
        .delete(authSessions)
        .where(
          and(
            eq(authSessions.id, sid),
            eq(authSessions.userId, id),
            eq(authSessions.refreshTokenHash, hash),
          ),
        );
    } else {
      await this.drizzle.db
        .update(users)
        .set({ refreshTokenHash: null })
        .where(and(eq(users.id, id), eq(users.refreshTokenHash, hash)));
    }
  }
}
