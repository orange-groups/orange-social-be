import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { sql } from 'drizzle-orm';
import { DrizzleService } from '../../database/drizzle.service';
import { notBlocked } from '../../database/not-blocked';
import type { PostResponseDto } from '../posts/dto/post-response.dto';
import { PostsService } from '../posts/posts.service';
import type { FeedQueryDto } from './dto/feed-query.dto';
import {
  RecommendationRanker,
  type RankedCandidate,
} from './recommendation-ranker';
type Session = { id: string; mode: 'ranked' | 'fallback'; expiresAt: string };
@Injectable()
export class RecommendedFeedService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly posts: PostsService,
    private readonly ranker: RecommendationRanker,
  ) {}
  private visible(viewer: string) {
    return sql`p.group_id is null and p.deleted_at is null and u.deleted_at is null
      and ${notBlocked(viewer, sql`p.author_id`)}
      and (p.author_id=${viewer}::uuid or p.privacy='public' or (p.privacy='friends' and exists(select 1 from friendships f where f.user_id=${viewer}::uuid and f.friend_id=p.author_id))) and not exists(select 1 from feed_hidden_posts h where h.user_id=${viewer}::uuid and h.post_id=p.id)`;
  }
  private async candidates(viewer: string): Promise<RankedCandidate[]> {
    const rows = await this.drizzle.db.execute<
      Omit<RankedCandidate, 'createdAt'> & { createdAt: string }
    >(
      sql`select p.id,p.author_id as "authorId",p.created_at as "createdAt",p.reaction_count as "reactionCount",p.comment_count as "commentCount",exists(select 1 from friendships f where f.user_id=${viewer}::uuid and f.friend_id=p.author_id) as "isFriend" from posts p join users u on u.id=p.author_id where ${this.visible(viewer)} order by p.created_at desc,p.id desc limit 1000`,
    );
    return rows.map((row) => ({ ...row, createdAt: new Date(row.createdAt) }));
  }
  private async start(viewer: string) {
    let ids: string[],
      mode: Session['mode'] = 'ranked';
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const candidates = await this.candidates(viewer);
      ids = await Promise.race([
        this.ranker.rank(candidates, Date.now()),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('RANK_TIMEOUT')), 1000);
          timer.unref();
        }),
      ]);
      const allowed = new Set(candidates.map((p) => p.id));
      if (
        ids.length !== candidates.length ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !allowed.has(id))
      )
        throw new Error('INVALID_RANKING');
    } catch {
      // Only a NEW session may switch to chronological ordering. Failure here propagates.
      mode = 'fallback';
      ids = (await this.candidates(viewer)).map((p) => p.id);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return this.drizzle.db.transaction(async (tx) => {
      const [session] = await tx.execute<Session>(
        sql`insert into feed_rank_sessions(user_id,mode) values(${viewer}::uuid,${mode}) returning id,mode,expires_at as "expiresAt"`,
      );
      if (ids.length)
        await tx.execute(
          sql`insert into feed_rank_items(session_id,position,post_id) values ${sql.join(
            ids.map(
              (id, position) =>
                sql`(${session.id}::uuid,${position},${id}::uuid)`,
            ),
            sql`,`,
          )}`,
        );
      return session;
    });
  }
  private decode(cursor: string) {
    const match = /^([0-9a-f-]{36}):([0-9]{1,4})$/i.exec(cursor);
    if (!match || !isUUID(match[1]) || Number(match[2]) > 1000)
      throw new BadRequestException('Cursor đề xuất không hợp lệ.');
    return { id: match[1], position: Number(match[2]) };
  }
  async list(viewer: string, { limit, cursor }: FeedQueryDto) {
    let session: Session;
    let position = 0;
    if (cursor) {
      const decoded = this.decode(cursor);
      position = decoded.position;
      const [row] = await this.drizzle.db.execute<Session>(
        sql`select id,mode,expires_at as "expiresAt" from feed_rank_sessions where id=${decoded.id}::uuid and user_id=${viewer}::uuid and expires_at>clock_timestamp()`,
      );
      if (!row)
        throw new ConflictException(
          'Phiên đề xuất đã hết hạn. Vui lòng tải lại.',
        );
      session = row;
    } else session = await this.start(viewer);
    const items: PostResponseDto[] = [];
    let more = false;
    // Scan persisted positions, rechecking authorization on every batch and hydration.
    while (position < 1000) {
      const rows = await this.drizzle.db.execute<{
        id: string;
        position: number;
      }>(
        sql`select p.id,r.position from feed_rank_items r join posts p on p.id=r.post_id join users u on u.id=p.author_id where r.session_id=${session.id}::uuid and r.position>=${position} and ${this.visible(viewer)} order by r.position limit ${limit + 1}`,
      );
      if (!rows.length) break;
      const hydrated = new Map(
        (
          await this.posts.listVisibleByIds(
            viewer,
            rows.map((r) => r.id),
          )
        ).map((p) => [p.id, p]),
      );
      for (const row of rows) {
        const post = hydrated.get(row.id);
        if (post && items.length === limit) {
          more = true;
          break;
        }
        position = row.position + 1;
        if (post) items.push(post);
      }
      if (more || rows.length < limit + 1) break;
    }
    return {
      items,
      nextCursor: more ? `${session.id}:${position}` : null,
      hasMore: more,
      sessionId: session.id,
      mode: session.mode,
      expiresAt: new Date(session.expiresAt).toISOString(),
    };
  }
  async updates(viewer: string, sessionId: string) {
    // A background probe must not create another ranked session.
    const [session] = await this.drizzle.db.execute<{
      expired: boolean;
      hasNewPosts: boolean;
    }>(sql`
      select s.expires_at <= clock_timestamp() as expired, exists (
        select 1 from posts p join users u on u.id=p.author_id
        where p.created_at > s.created_at and p.author_id <> s.user_id
          and ${this.visible(viewer)}
      ) as "hasNewPosts"
      from feed_rank_sessions s
      where s.id=${sessionId}::uuid and s.user_id=${viewer}::uuid
    `);
    if (!session || session.expired)
      throw new ConflictException(
        'Phiên đề xuất đã hết hạn. Vui lòng tải lại.',
      );
    return { hasNewPosts: session.hasNewPosts };
  }

  async hide(viewer: string, id: string) {
    return this.drizzle.db.transaction(async (tx) => {
      await this.posts.lockVisiblePost(tx, viewer, id);
      await tx.execute(
        sql`insert into feed_hidden_posts(user_id,post_id) values(${viewer}::uuid,${id}::uuid) on conflict do nothing`,
      );
      return { postId: id, hidden: true };
    });
  }
  async undo(viewer: string, id: string) {
    await this.drizzle.db.execute(
      sql`delete from feed_hidden_posts where user_id=${viewer}::uuid and post_id=${id}::uuid`,
    );
    return { postId: id, hidden: false };
  }
  /** Internal maintenance only, bounded; no public destructive endpoint. */
  async cleanupSessions(limit = 100) {
    const rows = await this.drizzle.db.execute(
      sql`delete from feed_rank_sessions where id in (select id from feed_rank_sessions where expires_at<clock_timestamp() order by expires_at limit ${Math.min(1000, Math.max(1, limit))}) returning id`,
    );
    return { deleted: rows.length };
  }
}
