import { Injectable } from '@nestjs/common';

export type RankedCandidate = {
  id: string;
  authorId: string;
  createdAt: Date;
  reactionCount: number;
  commentCount: number;
  isFriend: boolean;
  isFollowing?: boolean;
  mutualFriendCount?: number;
  strongReactionCount?: number;
  uniqueCommenterCount?: number;
  saveCount?: number;
  recentReactions2h?: number;
  recentComments2h?: number;
  recentSaves2h?: number;
  authorReactAffinity30d?: number;
  authorCommentAffinity30d?: number;
  authorDmAffinity14d?: number;
  friendReactions?: number;
  friendComments?: number;
  hiddenAuthorCount30d?: number;
};

const MAX_SIGNAL_COUNT = 1000;
const HOUR_MS = 3_600_000;
const HOT_GRAVITY = 1.5;

function clampCount(value: number | undefined): number {
  if (!Number.isFinite(value) || value === undefined || value <= 0) return 0;
  return Math.min(value, MAX_SIGNAL_COUNT);
}

export function computeHotScore(
  candidate: RankedCandidate,
  now: number,
): number {
  const ageHours = Math.max(0, now - candidate.createdAt.getTime()) / HOUR_MS;
  const totalReactions = clampCount(candidate.reactionCount);
  const strongReactions = Math.min(
    totalReactions,
    clampCount(candidate.strongReactionCount),
  );
  const uniqueCommenters = clampCount(
    candidate.uniqueCommenterCount ?? candidate.commentCount,
  );
  const saves = clampCount(candidate.saveCount);

  const engagement =
    totalReactions +
    0.5 * strongReactions +
    3.0 * uniqueCommenters +
    4.0 * saves;

  const velocity2h =
    clampCount(candidate.recentReactions2h) +
    3.0 * clampCount(candidate.recentComments2h) +
    4.0 * clampCount(candidate.recentSaves2h);

  return (
    (Math.log1p(engagement) + 1.5 * Math.log1p(velocity2h)) /
    Math.pow(ageHours + 2, HOT_GRAVITY)
  );
}

export function computeRelevanceScore(candidate: RankedCandidate): number {
  const relation =
    (candidate.isFriend ? 3.0 : 0) +
    (candidate.isFollowing ? 2.0 : 0) +
    Math.min(1.5, 0.3 * clampCount(candidate.mutualFriendCount));

  const affinity = Math.min(
    4.0,
    0.5 * clampCount(candidate.authorReactAffinity30d) +
      1.2 * clampCount(candidate.authorCommentAffinity30d) +
      1.0 * clampCount(candidate.authorDmAffinity14d),
  );

  const social = Math.min(
    3.0,
    1.0 * clampCount(candidate.friendReactions) +
      1.5 * clampCount(candidate.friendComments),
  );

  const negative = Math.min(
    6.0,
    2.0 * clampCount(candidate.hiddenAuthorCount30d),
  );

  return relation + affinity + social - negative;
}

export function computeFeedScore(
  candidate: RankedCandidate,
  now: number,
): number {
  const ageHours = Math.max(0, now - candidate.createdAt.getTime()) / HOUR_MS;
  const hot = computeHotScore(candidate, now);
  const relevance = computeRelevanceScore(candidate);
  return 0.45 * hot + 0.55 * (relevance / (1 + 0.05 * ageHours));
}

/** Bounded local policy. No private text, embeddings, or inferred demographics. */
@Injectable()
export class RecommendationRanker {
  rank(candidates: RankedCandidate[], now: number): Promise<string[]> {
    const scores = new Map<string, number>();
    for (const candidate of candidates) {
      scores.set(candidate.id, computeFeedScore(candidate, now));
    }

    const remaining = [...candidates].sort(
      (a, b) =>
        (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
        b.createdAt.getTime() - a.createdAt.getTime() ||
        b.id.localeCompare(a.id),
    );

    const ordered: RankedCandidate[] = [];
    while (remaining.length) {
      const recent = new Set(ordered.slice(-2).map((p) => p.authorId));
      const diverse = remaining.findIndex((p) => !recent.has(p.authorId));
      ordered.push(remaining.splice(diverse < 0 ? 0 : diverse, 1)[0]);
    }

    return Promise.resolve(ordered.map((p) => p.id));
  }
}
