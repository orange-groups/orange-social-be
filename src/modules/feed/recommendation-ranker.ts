import { Injectable } from '@nestjs/common';
export type RankedCandidate = {
  id: string;
  authorId: string;
  createdAt: Date;
  reactionCount: number;
  commentCount: number;
  isFriend: boolean;
};
/** Bounded local policy. No private text, embeddings, or inferred demographics. */
@Injectable()
export class RecommendationRanker {
  rank(candidates: RankedCandidate[], now: number): Promise<string[]> {
    const score = (p: RankedCandidate) =>
      (p.isFriend ? 50 : 0) +
      8 * Math.log1p(Math.min(p.reactionCount, 1000)) +
      4 * Math.log1p(Math.min(p.commentCount, 1000)) -
      Math.max(0, now - p.createdAt.getTime()) / 7200000;
    const remaining = [...candidates].sort(
      (a, b) =>
        score(b) - score(a) ||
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
