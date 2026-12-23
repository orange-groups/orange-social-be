# Approved full-feature backend contracts

Worker 1 implementation contract, 2026-11-29. Existing success/error envelopes and Bearer JWT remain. UUID IDs, UTC timestamps. All list routes use `limit` (1–50, default 10), `cursor`; return `{items,nextCursor,hasMore}`. New contracts below are being implemented incrementally; progress/commits in `/tmp/orange-full-worker-1-progress.txt` distinguish available code. No remote migration/provider writes authorized.

## Public reading

These read-only routes always use guest visibility, even if a session exists. Member APIs keep their existing authentication requirements.

- `GET /public/posts` accepts optional `authorId`, `limit` and `cursor`. Returns a newest-first page of public, non-group posts from active authors. Post IDs are UUID cursors; use the returned `nextCursor` with the same filter.
- `GET /public/posts/:postId` returns a public post or 404. Members use `GET /posts/:postId` for their own permissions, reactions and restricted content.
- `GET /public/profile/:userId` returns a public profile with `friendCount` and a neutral relationship. No email or date of birth is returned.
- `GET /media/public/assets/:id/content` streams an attached managed asset of a public post. The service checks the attachment and parent visibility before and after storage I/O.

See `test/full-posts.e2e-spec.ts` and `test/full-media.e2e-spec.ts` for authorization, paging and visibility changes.

## Following

See [OpenAPI for the follow routes](./follows.openapi.yaml). The baseline database already contains `follows`; no additional migration is required.

- `PUT /follows/:userId` follows the active target. `DELETE /follows/:userId` removes only the caller's outgoing follow. Both return the target's `{isFollowing, followerCount, followingCount}`. Repeated calls leave one or zero rows. Self-targeting returns 400, unknown/deactivated targets return 404. Neither action changes friendships, invitations, chat permissions, or post privacy.
- `GET /follows` lists the caller's active followed accounts, most recent first. `GET /feed/following` lists only their public personal posts, including when the caller is also a friend. Both require JWT. Cursors are specific to the viewer and list. For You and Friends are independent; unfollowing does not hide a public post from recommendations.
- `GET /profile/:userId`, `GET /public/profile/:userId` and `GET/PATCH /profile/me` include the same three fields. Counts exclude deleted accounts. Guest and self profiles always have `isFollowing: false`.

## Write limits

Limits are rolling and independent per authenticated account. Repeated text is compared after Unicode NFKC normalization, whitespace folding, trimming and lowercasing. Media-only posts use only the total limit.

| Action | Per minute | Additional rule |
| --- | ---: | --- |
| New posts | 6 | Up to 2 with the same text in 30 seconds |
| Comments and replies together | 20 | Up to 2 with the same text in 15 seconds across posts |
| Messages (REST + `chat:send`) | 60 | Up to 5 with the same text in 10 seconds across conversations |
| New friend requests | 10 | Up to 2 to the same person in 60 seconds, including cancelled invitations |
| Follow requests (`PUT`) | 20 | Unfollow remains available |
| Reaction requests (`PUT`) | 60 | Remove remains available |

The first four checks use PostgreSQL within the creation transaction, after actor locks and request replay checks. Successful retries with the same `requestId` or an existing pending invitation do not consume another slot. Soft deletion does not reset volume limits. Follow and reaction PUT attempts are counted per API process, including retries; counters reset at restart and are independent across replicas.

These limits return HTTP 429 with `error.code=TOO_MANY_REQUESTS` and a CORS-exposed `Retry-After` header in seconds. Socket.IO `chat:send` emits `exception` with `{code: "TOO_MANY_REQUESTS", retryAfter: number}`. Existing OTP and media quotas remain separate.

## G2 Posts
- POST /posts multipart existing `content`, `files`, add `privacy` (public default; public/friends/only_me). PATCH /posts/:postId JSON `{revision:number,content?:string,privacy?:...}`. Full post response adds `revision:number`; permissions reflect actor ownership. Revision required for PATCH; conflict 409, deleted/missing/nonowner 404.
- DELETE /posts/:postId idempotent owner soft delete -> `{id,deleted:true}`. New private use of legacy public media fails 409 until reuploaded through protected media flow.
- POST /posts/lookup `{ids:UUID[]}` (1–50) returns currently visible posts in input order, omitting duplicates, inaccessible and missing posts.
- POST /posts/changes `{feed:'recommended'|'friends'|'following',items:[{id:UUID,revision:integer}]}` and guest POST /public/posts/changes `{items}` recheck 1–50 cached versions. Both return HTTP 200, `Cache-Control: no-store` and `{unchanged:[{id,revision,commentCount,reactionCount,currentUserReaction}],updated:PostResponseDto[]}` inside `data`. Deduplicate by ID, use the last supplied revision and omit missing, deleted, hidden or out-of-scope posts. Guests see public posts only. The client keeps its ordering by matching IDs. See [OpenAPI](post-changes.openapi.yaml).
- PUT /posts/:postId/reaction `{type?:"love"|"like"|"haha"|"wow"|"sad"|"angry"}` defaults to love. DELETE removes the reaction. Both return `{postId,reactionCount,currentUserReaction}`. Switching types does not increment the count or notify again.

## G3 Comments
- Existing POST /posts/:postId/comments `{requestId:UUID,content:string,replyToId?:UUID}`; replyToId root or reply, normalized to root. Return `{comment,commentCount}`. Existing requestId retry dedup; changed payload ->409.
- GET /posts/:postId/comments roots newest first; GET /posts/:postId/comments/:commentId/replies oldest first. Comment `{id,content:string|null,author:UserSummary|null,createdAt,updatedAt,revision,parentId,replyToId,deleted:boolean,replyCount,permissions:{canEdit,canDelete}}`; deleted roots with live replies become anonymous tombstones.
- PATCH /posts/:postId/comments/:commentId `{revision:number,content:string}` -> `{comment,commentCount}`. DELETE same -> `{id,deleted:true,commentCount}`. Only author edits; author/post owner deletes. Dedup notifications to reply target and post owner, no self notification.

## G4 Saved (including SAVE-04)
- PUT /saved/:postId -> `{postId,saved:true}` (visible post required); DELETE /saved/:postId -> `{postId,saved:false}` (visibility not needed).
- GET /saved with optional `q` and `filter=media|text` -> page of `{postId,savedAt,available:boolean,post:PostResponse|null}`. Unavailable rows reveal no author/content/preview. Search and filters apply only to currently visible posts before pagination. GET /saved/:postId -> `{postId,saved:boolean}`.

## G5 Media / POST-04
- POST /media/assets multipart `file`, `purpose=post`, `requestId:UUID` -> `{id,type,bytes,status}`; server authenticated provider storage only, no storage URL. DELETE /media/assets/:assetId cancels owned unattached upload -> `{id,cancelled:true}`.
- Post create additionally accepts JSON `{content?,privacy?,requestId?:UUID,assetIds?:UUID[]}` (multipart remains supported). Post PATCH adds ordered `mediaIds?:UUID[]` (existing attachment IDs retained), `assetIds?:UUID[]` (new owned post assets appended). All attached media served as `/media/assets/:assetId/content`; Bearer fetch -> blob; no-store. No public/signed provider URLs in restricted content responses. Legacy public media fails closed on restricted use; safe replacement is upload new protected asset and remove all legacy attachments in same PATCH.
- GET /media/assets/:assetId/content authenticates and checks current parent permissions on each read. Cleanup is internal CLI/service only, bounded leases and retries; no public cleanup route. Avatar/cover remain public; managed lifecycle cleanup preserves unknown legacy assets.

## G6 Chat (including CHAT-09)
- GET /chat/conversations page. GET /chat/with/:userId -> `{conversation:null|{id,...},canSend:boolean}`; opening never creates empty conversation.
- POST /chat/messages `{receiverId:UUID,requestId:UUID,content:string}` -> message `{id,conversationId,senderId,content,createdAt}`. Same request retry returns same message; changed payload 409. Friend-only send serialized with unfriend; old history remains readable.
- GET /chat/conversations/:conversationId/messages?cursor=&after=UUID page (older pages with cursor, reconnect newer with after; mutually exclusive). POST /chat/conversations/:conversationId/read `{messageId:UUID}` -> monotonic `{conversationId,lastReadMessageId}`.
- Socket namespace /chat authenticates handshake `auth.token`; server user rooms only. Events `chat:changed` (refresh conversations/history/read), `chat:typing` input `{receiverId,isTyping}` -> other current friend `{userId,isTyping,expiresAt}`, `chat:presence` input `{userId}` ack -> `{userId,online}`. No drafts persisted. Reauthenticate on events, expire connection when token expires; disconnect/logout clears client listeners/state. Polling REST remains authoritative fallback.

## Retired endpoints (G7)
The `/stories` routes have been removed. Uploads with `purpose=story` return 400. Existing assets of this type cannot be completed, cancelled or read through media endpoints. Keep the original migrations and tables. The existing cleanup job still handles expired files.

## G8 Recommended feed (including FEED-07)
- GET /feed remains friends chronological. GET /feed/recommended -> `{items,nextCursor,hasMore,mode:'ranked'|'fallback',expiresAt}`. Cursor binds persisted stable session to viewer; refresh omits cursor. Session expires 30min; 409 reload. Candidate signals only age/interaction/friendship; deterministic diversity and cold start public content. Revalidate visibility/deletion/hides each page. First ranking failure falls back to latest visible; subsequent failure propagates (no mixed ordering).
- PUT /feed/hidden/:postId -> `{postId,hidden:true}` visible post required. DELETE -> `{postId,hidden:false}`; private hide retained until undo. Existing session and future sessions exclude hides.

## Defaults / deployment
New configurable limits and exact setup/migrations will be documented with implementation. Existing avatar 2MiB, cover 5MiB, post max 4 images +1 video/20MiB total remain. Required parser binaries: ImageMagick `magick`/`identify` and `ffprobe`; bounded decode/timeout; missing binary fails closed. No new npm packages. Authenticated Cloudinary storage/proxy requires deployment verification; no provider calls performed in development checks.

Contract refinement: POST-04 PATCH `mediaOrder?:UUID[]` is the exact arbitrary final interleaving of retained attachment IDs and newly uploaded asset IDs. Must equal the set selected by mediaIds+assetIds; duplicates/missing/unknown entries fail 400. Chat message response adds `sequence:number` increasing under conversation lock (ordering/read/reconnect use sequence, never transaction-start timestamp). Conversation item: `{id,peer:UserSummary|null,latestMessage:Message|null,unreadCount:number,lastReadMessageId:string|null,peerLastReadMessageId:string|null,canSend:boolean,updatedAt:string}`. Open-with returns this item or null plus canSend.

G3 refinement: every comment/reply includes `replyTo:UserSummary|null`, resolved from persisted replyToId (independent of current reply page); null for deleted/inactive target. Author/reply target/count hydration is batched per page. Socket.IO default transport path `/socket.io`, namespace `/chat`.

G5 deployment dependency: apply migrations 0001, 0002, then 0003_media_assets.sql before managed media routes/cleanup. POST /profile/me/avatar and /cover use managed validated uploads; DELETE /profile/me/avatar and /cover return nullable URL. Limits: MEDIA_UPLOADS_PER_MINUTE=10, MEDIA_UPLOADS_PER_DAY=200, MEDIA_BYTES_PER_DAY=524288000, MEDIA_UNATTACHED_TTL_MS=3600000, MEDIA_CLEANUP_DELAY_MS=3600000. Internal MediaCleanupService.cleanupBatch(limit) claims at most 100 assets, leases provider deletion for 60s, and permits at most 3 attempts. Missing decoder binaries fail closed. No provider operation or remote migration was run for this slice.

G6 implemented transport detail: messages pages return items oldest→newest within each page; default/cursor selects older messages and nextCursor is that page's oldest ID. Reconnect `after` selects ascending newer messages and nextCursor is that page's newest ID; continue reconnect with `after=nextCursor`. Do not turn reconnect cursor into an older-history cursor. Socket additionally supports `chat:send` with the exact POST /chat/messages DTO and durable message acknowledgement; REST POST remains authoritative fallback. Send limit 60 new messages/minute/sender; retries do not consume this limit. Apply additive migration 0004_chat.sql. No empty conversation is persisted by open-with. Pair user locks are shared with unfriend; requestId retries are serialized independently before pair locks. Each persisted message increments a locked conversation sequence. Read marker uses greatest(sequence); socket change hints contain no message content.

G8 runtime: apply 0006_recommendations.sql. Persisted sessions last30min and contain up to1000 latest currently authorized/non-hidden candidates. Rule score = friend50 + 8*log1p(min(reactions,1000)) + 4*log1p(min(comments,1000)) - ageHours/2; deterministic ties newest timestamp/id. Diversity avoids the last2 authors while another author remains. Only a NEW session may fallback to chronological after local ranker failure/1s timeout; mode is persisted, later source errors propagate. Opaque cursor is session UUID + persisted next position (viewer/expiry checked server-side). Every page rechecks permissions/hides and hydrates current posts; holes are scanned forward without reranking. Firstpage cold start includes public+own authorized posts; empty means real empty. Hides persist until explicit undo and apply to existing/future sessions. Internal cleanupSessions(limit) expires persisted session rows; no public cleanup route. No remote ranker/provider dependency.

Operator cleanup entrypoint: after build, `npm run cleanup -- 20` runs one bounded batch of media deletion and expired ranking-session pruning, then closes connections. Run from backend cwd with reviewed target DATABASE_URL and Cloudinary credentials; caller/scheduler owns cadence. No cleanup command was run against a real provider during implementation. Lease expiry permits interrupted deletes to be retried, capped at3 attempts; errorCode remains for operational review. Do not shorten unattached TTL below expected upload/compose time. No public cleanup endpoint is exposed.

Legacy quota rule: a media PATCH that adds managed assets cannot retain legacy attachments with unknown stored byte size (409; reupload/replace those attachments). Content-only public edits and removal/reordering of existing legacy attachments remain available. This prevents treating unknown legacy bytes as zero when enforcing the20MiB final-post budget.
