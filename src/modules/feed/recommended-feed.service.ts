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
const MAX_RANKED_CANDIDATES = 60;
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
    >(sql`
      with base as (
        select p.id, p.author_id, p.created_at, p.reaction_count, p.comment_count
        from posts p
        join users u on u.id = p.author_id
        where ${this.visible(viewer)}
        order by p.created_at desc, p.id desc
        limit ${MAX_RANKED_CANDIDATES}
      ),
      viewer_friends as (
        select f.friend_id as user_id
        from friendships f
        where f.user_id = ${viewer}::uuid
      ),
      viewer_following as (
        select fl.following_id as user_id
        from follows fl
        where fl.follower_id = ${viewer}::uuid
      ),
      viewer_network as (
        select user_id from viewer_friends
        union
        select user_id from viewer_following
      ),
      post_react_stats as (
        select
          pr.post_id,
          count(*) filter (where pr.type::text in ('love', 'haha', 'wow'))::int as strong_reactions,
          count(*) filter (where pr.created_at >= clock_timestamp() - interval '2 hours')::int as recent_reactions_2h,
          count(*) filter (where pr.user_id in (select user_id from viewer_network))::int as friend_reactions
        from post_reactions pr
        where pr.post_id in (select id from base)
        group by pr.post_id
      ),
      post_comment_stats as (
        select
          c.post_id,
          count(distinct c.author_id)::int as unique_commenters,
          count(*) filter (where c.created_at >= clock_timestamp() - interval '2 hours')::int as recent_comments_2h,
          count(distinct c.author_id) filter (where c.author_id in (select user_id from viewer_network))::int as friend_comments
        from comments c
        where c.deleted_at is null
          and c.post_id in (select id from base)
        group by c.post_id
      ),
      post_save_stats as (
        select
          sp.post_id,
          count(*)::int as save_count,
          count(*) filter (where sp.created_at >= clock_timestamp() - interval '2 hours')::int as recent_saves_2h
        from saved_posts sp
        where sp.post_id in (select id from base)
        group by sp.post_id
      ),
      candidate_authors as (
        select distinct author_id from base
      ),
      author_mutuals as (
        select f.user_id as author_id, count(*)::int as mutual_count
        from friendships f
        where f.user_id in (select author_id from candidate_authors)
          and f.friend_id in (select user_id from viewer_friends)
          and f.user_id <> ${viewer}::uuid
        group by f.user_id
      ),
      author_react_affinity as (
        select p.author_id, count(*)::int as cnt
        from post_reactions pr
        join posts p on p.id = pr.post_id
        where pr.user_id = ${viewer}::uuid
          and pr.created_at >= clock_timestamp() - interval '30 days'
          and p.author_id in (select author_id from candidate_authors)
        group by p.author_id
      ),
      author_comment_affinity as (
        select p.author_id, count(*)::int as cnt
        from comments c
        join posts p on p.id = c.post_id
        where c.author_id = ${viewer}::uuid
          and c.deleted_at is null
          and c.created_at >= clock_timestamp() - interval '30 days'
          and p.author_id in (select author_id from candidate_authors)
        group by p.author_id
      ),
      author_dm_affinity as (
        select
          case when conv.user_low = ${viewer}::uuid then conv.user_high else conv.user_low end as author_id,
          count(*)::int as cnt
        from chat_messages m
        join chat_conversations conv on conv.id = m.conversation_id
        where m.sender_id = ${viewer}::uuid
          and m.created_at >= clock_timestamp() - interval '14 days'
          and (conv.user_low = ${viewer}::uuid or conv.user_high = ${viewer}::uuid)
        group by 1
      ),
      author_hidden as (
        select p.author_id, count(*)::int as cnt
        from feed_hidden_posts h
        join posts p on p.id = h.post_id
        where h.user_id = ${viewer}::uuid
          and h.created_at >= clock_timestamp() - interval '30 days'
          and p.author_id in (select author_id from candidate_authors)
        group by p.author_id
      )
      select
        b.id,
        b.author_id as "authorId",
        b.created_at as "createdAt",
        b.reaction_count as "reactionCount",
        b.comment_count as "commentCount",
        (vf.user_id is not null) as "isFriend",
        (vfl.user_id is not null) as "isFollowing",
        coalesce(am.mutual_count, 0)::int as "mutualFriendCount",
        coalesce(prs.strong_reactions, 0)::int as "strongReactionCount",
        coalesce(pcs.unique_commenters, 0)::int as "uniqueCommenterCount",
        coalesce(pss.save_count, 0)::int as "saveCount",
        coalesce(prs.recent_reactions_2h, 0)::int as "recentReactions2h",
        coalesce(pcs.recent_comments_2h, 0)::int as "recentComments2h",
        coalesce(pss.recent_saves_2h, 0)::int as "recentSaves2h",
        coalesce(ara.cnt, 0)::int as "authorReactAffinity30d",
        coalesce(aca.cnt, 0)::int as "authorCommentAffinity30d",
        coalesce(ada.cnt, 0)::int as "authorDmAffinity14d",
        coalesce(prs.friend_reactions, 0)::int as "friendReactions",
        coalesce(pcs.friend_comments, 0)::int as "friendComments",
        coalesce(ah.cnt, 0)::int as "hiddenAuthorCount30d"
      from base b
      left join viewer_friends vf on vf.user_id = b.author_id
      left join viewer_following vfl on vfl.user_id = b.author_id
      left join post_react_stats prs on prs.post_id = b.id
      left join post_comment_stats pcs on pcs.post_id = b.id
      left join post_save_stats pss on pss.post_id = b.id
      left join author_mutuals am on am.author_id = b.author_id
      left join author_react_affinity ara on ara.author_id = b.author_id
      left join author_comment_affinity aca on aca.author_id = b.author_id
      left join author_dm_affinity ada on ada.author_id = b.author_id
      left join author_hidden ah on ah.author_id = b.author_id
      order by b.created_at desc, b.id desc
    `);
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
    if (!match || !isUUID(match[1]) || Number(match[2]) > MAX_RANKED_CANDIDATES)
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
    while (position < MAX_RANKED_CANDIDATES) {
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
