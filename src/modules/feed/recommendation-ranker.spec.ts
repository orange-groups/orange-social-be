import {
  computeFeedScore,
  computeHotScore,
  computeRelevanceScore,
  RecommendationRanker,
  type RankedCandidate,
} from './recommendation-ranker';

describe('RecommendationRanker', () => {
  const ranker = new RecommendationRanker();
  const now = new Date('2026-12-24T01:00:00.000Z').getTime();

  function makeCandidate(
    overrides: Partial<RankedCandidate> & { id: string; authorId: string },
  ): RankedCandidate {
    return {
      createdAt: new Date(now - 30 * 60 * 1000),
      reactionCount: 0,
      commentCount: 0,
      isFriend: false,
      ...overrides,
    };
  }

  it('weights saves, unique commenters, strong reactions, and 2h velocity in hot score', () => {
    const plain = makeCandidate({
      id: 'p1',
      authorId: 'a1',
      reactionCount: 10,
      uniqueCommenterCount: 1,
    });
    const discussedAndSaved = makeCandidate({
      id: 'p2',
      authorId: 'a2',
      reactionCount: 10,
      strongReactionCount: 6,
      uniqueCommenterCount: 5,
      saveCount: 3,
      recentReactions2h: 4,
      recentComments2h: 2,
    });

    expect(computeHotScore(discussedAndSaved, now)).toBeGreaterThan(
      computeHotScore(plain, now),
    );
  });

  it('decays hot score smoothly with post age', () => {
    const fresh = makeCandidate({
      id: 'p1',
      authorId: 'a1',
      createdAt: new Date(now - 60 * 60 * 1000),
      reactionCount: 20,
      uniqueCommenterCount: 5,
    });
    const old = makeCandidate({
      id: 'p2',
      authorId: 'a2',
      createdAt: new Date(now - 48 * 60 * 60 * 1000),
      reactionCount: 20,
      uniqueCommenterCount: 5,
    });

    expect(computeHotScore(fresh, now)).toBeGreaterThan(
      computeHotScore(old, now),
    );
    expect(computeHotScore(old, now)).toBeGreaterThan(0);
  });

  it('scores social relevance from relationship, affinity, network engagement, and negative hides', () => {
    const stranger = makeCandidate({ id: 'p1', authorId: 'a1' });
    const closeFriend = makeCandidate({
      id: 'p2',
      authorId: 'a2',
      isFriend: true,
      isFollowing: true,
      authorReactAffinity30d: 4,
      authorCommentAffinity30d: 2,
      friendComments: 1,
    });
    const repeatedlyHidden = makeCandidate({
      id: 'p3',
      authorId: 'a3',
      isFollowing: true,
      hiddenAuthorCount30d: 3,
    });

    expect(computeRelevanceScore(closeFriend)).toBeGreaterThan(
      computeRelevanceScore(stranger),
    );
    expect(computeRelevanceScore(repeatedlyHidden)).toBeLessThan(
      computeRelevanceScore(stranger),
    );
  });

  it('ranks candidates by combined feed score and preserves author diversity', async () => {
    const candidates = [
      makeCandidate({
        id: 'p-top-1',
        authorId: 'a1',
        isFriend: true,
        reactionCount: 40,
        uniqueCommenterCount: 10,
      }),
      makeCandidate({
        id: 'p-top-2',
        authorId: 'a1',
        isFriend: true,
        reactionCount: 35,
        uniqueCommenterCount: 9,
      }),
      makeCandidate({
        id: 'p-other-1',
        authorId: 'a2',
        isFollowing: true,
        reactionCount: 15,
        uniqueCommenterCount: 4,
      }),
      makeCandidate({
        id: 'p-other-2',
        authorId: 'a3',
        reactionCount: 5,
      }),
    ];

    expect(computeFeedScore(candidates[0], now)).toBeGreaterThan(
      computeFeedScore(candidates[2], now),
    );

    const ordered = await ranker.rank(candidates, now);
    expect(ordered).toEqual(['p-top-1', 'p-other-1', 'p-other-2', 'p-top-2']);
  });
});
