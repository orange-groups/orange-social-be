# Full approved requirements verification

> Historical test results. G7 (Stories) has since been retired. For the current API and media compatibility rules, see [Full feature contracts](FULL_FEATURE_CONTRACTS.md#retired-endpoints-g7).

Worker 3 QA — G2–G9, all P0/P1 and CROSS-01…12. Explicit products excluded by requirements and P2 direct upload remain excluded. This is an evidence ledger, not a completion claim.

## Acceptance matrix

| UC | Priority | Acceptance subject | Independent evidence | Current status |
| --- | --- | --- | --- | --- |
| CHAT-01 | P0 | Bắt đầu hoặc mở hội thoại | HTTP + PG pair/idempotency/read race + socket + frontend | Implemented; full-chat HTTP/PG/socket 7/7 + selected-thread/account Node regressions; supervisor browser send/receive PASS |
| CHAT-02 | P0 | Xem danh sách hội thoại | HTTP + PG pair/idempotency/read race + socket + frontend | Implemented; full-chat HTTP/PG/socket 7/7 + selected-thread/account Node regressions; supervisor browser send/receive PASS |
| CHAT-03 | P0 | Đọc và tải thêm lịch sử | HTTP + PG pair/idempotency/read race + socket + frontend | Implemented; full-chat HTTP/PG/socket 7/7 + selected-thread/account Node regressions; supervisor browser send/receive PASS |
| CHAT-04 | P0 | Gửi và nhận tin nhắn | HTTP + PG pair/idempotency/read race + socket + frontend | Implemented; full-chat HTTP/PG/socket 7/7 + selected-thread/account Node regressions; supervisor browser send/receive PASS |
| CHAT-05 | P0 | Gửi lại sau lỗi hoặc mất xác nhận | HTTP + PG pair/idempotency/read race + socket + frontend | Implemented; full-chat HTTP/PG/socket 7/7 + selected-thread/account Node regressions; supervisor browser send/receive PASS |
| CHAT-06 | P0 | Đánh dấu đã đọc và đồng bộ nhiều thiết bị | HTTP + PG pair/idempotency/read race + socket + frontend | Implemented; full-chat HTTP/PG/socket 7/7 + selected-thread/account Node regressions; supervisor browser send/receive PASS |
| CHAT-07 | P0 | Mất kết nối, reconnect, hết phiên | HTTP + PG pair/idempotency/read race + socket + frontend | Implemented; full-chat HTTP/PG/socket 7/7 + selected-thread/account Node regressions; supervisor browser send/receive PASS |
| CHAT-08 | P0 | Hủy kết bạn trong khi đang chat | HTTP + PG pair/idempotency/read race + socket + frontend | Implemented; full-chat HTTP/PG/socket 7/7 + selected-thread/account Node regressions; supervisor browser send/receive PASS |
| CHAT-09 | P1 | Đang nhập và online | HTTP + PG pair/idempotency/read race + socket + frontend | Implemented; full-chat HTTP/PG/socket 7/7 + selected-thread/account Node regressions; supervisor browser send/receive PASS |
| FRIEND-01 | P0 | Từ chối lời mời | G1 verified; rerun regression | Implemented; G1 PG races/regressions rerun PASS; cross-feature unfriend regressions PASS |
| FRIEND-02 | P0 | Hủy kết bạn | G1 verified; rerun regression | Implemented; G1 PG races/regressions rerun PASS; cross-feature unfriend regressions PASS |
| FRIEND-03 | P0 | Gửi lại lời mời sau từ chối/hủy kết bạn | G1 verified; rerun regression | Implemented; G1 PG races/regressions rerun PASS; cross-feature unfriend regressions PASS |
| FRIEND-04 | P0 | Thao tác đồng thời và màn hình cũ | G1 verified; rerun regression | Implemented; G1 PG races/regressions rerun PASS; cross-feature unfriend regressions PASS |
| POST-01 | P0 | Sửa nội dung | HTTP + PG ownership/version/privacy race | Implemented; full-posts9/9 + full-media16/16 + snapshot/account Node; supervisor browser create/edit PASS |
| POST-02 | P0 | Đổi quyền riêng tư | HTTP + PG ownership/version/privacy race | Implemented; full-posts9/9 + full-media16/16 + snapshot/account Node; supervisor browser create/edit PASS |
| POST-03 | P0 | Xóa bài viết | HTTP + PG ownership/version/privacy race | Implemented; full-posts9/9 + full-media16/16 + snapshot/account Node; supervisor browser create/edit PASS |
| POST-04 | P1 | Sửa media và thứ tự hiển thị | HTTP + PG ownership/version/privacy race | Implemented; full-posts9/9 + full-media16/16 + snapshot/account Node; supervisor browser create/edit PASS |
| POST-05 | P0 | Xung đột sửa/xóa trên nhiều thiết bị | HTTP + PG ownership/version/privacy race | Implemented; full-posts9/9 + full-media16/16 + snapshot/account Node; supervisor browser create/edit PASS |
| COMMENT-01 | P0 | Sửa bình luận/reply của mình | HTTP + PG thread/count/idempotency/notifications | Implemented; full-comments-saved9/9 + private-draft Node; supervisor browser root/reply/tombstone/count PASS |
| COMMENT-02 | P0 | Xóa bình luận/reply của mình | HTTP + PG thread/count/idempotency/notifications | Implemented; full-comments-saved9/9 + private-draft Node; supervisor browser root/reply/tombstone/count PASS |
| COMMENT-03 | P0 | Chủ bài xóa bình luận trên bài của mình | HTTP + PG thread/count/idempotency/notifications | Implemented; full-comments-saved9/9 + private-draft Node; supervisor browser root/reply/tombstone/count PASS |
| COMMENT-04 | P0 | Trả lời bình luận gốc | HTTP + PG thread/count/idempotency/notifications | Implemented; full-comments-saved9/9 + private-draft Node; supervisor browser root/reply/tombstone/count PASS |
| COMMENT-05 | P0 | Trả lời một reply | HTTP + PG thread/count/idempotency/notifications | Implemented; full-comments-saved9/9 + private-draft Node; supervisor browser root/reply/tombstone/count PASS |
| COMMENT-06 | P0 | Mở và tải thêm replies | HTTP + PG thread/count/idempotency/notifications | Implemented; full-comments-saved9/9 + private-draft Node; supervisor browser root/reply/tombstone/count PASS |
| COMMENT-07 | P0 | Thông báo trả lời và chống trùng người nhận | HTTP + PG thread/count/idempotency/notifications | Implemented; full-comments-saved9/9 + private-draft Node; supervisor browser root/reply/tombstone/count PASS |
| COMMENT-08 | P0 | Xung đột sửa/xóa/trả lời | HTTP + PG thread/count/idempotency/notifications | Implemented; full-comments-saved9/9 + private-draft Node; supervisor browser root/reply/tombstone/count PASS |
| STORY-01 | P0 | Tạo và đăng story | HTTP + PG server expiry/views + frontend active tab | Implemented; full-stories6/6 actual HTTP/PG + active image/tab/focus Node; supervisor browser create/image/caption/self-exclusion/delete PASS |
| STORY-02 | P0 | Xem dải stories | HTTP + PG server expiry/views + frontend active tab | Implemented; full-stories6/6 actual HTTP/PG + active image/tab/focus Node; supervisor browser create/image/caption/self-exclusion/delete PASS |
| STORY-03 | P0 | Xem, chuyển và ghi nhận đã xem | HTTP + PG server expiry/views + frontend active tab | Implemented; full-stories6/6 actual HTTP/PG + active image/tab/focus Node; supervisor browser create/image/caption/self-exclusion/delete PASS |
| STORY-04 | P0 | Chủ story xem danh sách người xem | HTTP + PG server expiry/views + frontend active tab | Implemented; full-stories6/6 actual HTTP/PG + active image/tab/focus Node; supervisor browser create/image/caption/self-exclusion/delete PASS |
| STORY-05 | P0 | Xóa story | HTTP + PG server expiry/views + frontend active tab | Implemented; full-stories6/6 actual HTTP/PG + active image/tab/focus Node; supervisor browser create/image/caption/self-exclusion/delete PASS |
| STORY-06 | P0 | Hết hạn hoặc đổi quan hệ khi đang xem | HTTP + PG server expiry/views + frontend active tab | Implemented; full-stories6/6 actual HTTP/PG + active image/tab/focus Node; supervisor browser create/image/caption/self-exclusion/delete PASS |
| SAVE-01 | P0 | Lưu bài viết | HTTP + PG visibility/search/private list | Implemented incl P1 global search; full-comments-saved9/9 + saved cache race Node; supervisor browser persisted saved PASS |
| SAVE-02 | P0 | Xem và mở danh sách đã lưu | HTTP + PG visibility/search/private list | Implemented incl P1 global search; full-comments-saved9/9 + saved cache race Node; supervisor browser persisted saved PASS |
| SAVE-03 | P0 | Bỏ lưu | HTTP + PG visibility/search/private list | Implemented incl P1 global search; full-comments-saved9/9 + saved cache race Node; supervisor browser persisted saved PASS |
| SAVE-04 | P1 | Tìm trong bài đã lưu | HTTP + PG visibility/search/private list | Implemented incl P1 global search; full-comments-saved9/9 + saved cache race Node; supervisor browser persisted saved PASS |
| SAVE-05 | P0 | Đồng bộ và đổi quyền | HTTP + PG visibility/search/private list | Implemented incl P1 global search; full-comments-saved9/9 + saved cache race Node; supervisor browser persisted saved PASS |
| FEED-01 | P0 | Mở “Dành cho bạn” | unit/HTTP + PG stable session/current auth + frontend | Implemented incl P1 hide/undo; full-recommendations6/6 actual HTTP/PG + page-error/expiry/revalidation Node; supervisor ranked/friends/pages/cache/hide/undo browser PASS |
| FEED-02 | P0 | Tải thêm trong một lượt duyệt | unit/HTTP + PG stable session/current auth + frontend | Implemented incl P1 hide/undo; full-recommendations6/6 actual HTTP/PG + page-error/expiry/revalidation Node; supervisor ranked/friends/pages/cache/hide/undo browser PASS |
| FEED-03 | P0 | Người dùng mới/ít bạn/ít dữ liệu | unit/HTTP + PG stable session/current auth + frontend | Implemented incl P1 hide/undo; full-recommendations6/6 actual HTTP/PG + page-error/expiry/revalidation Node; supervisor ranked/friends/pages/cache/hide/undo browser PASS |
| FEED-04 | P0 | Làm mới và chuyển chế độ | unit/HTTP + PG stable session/current auth + frontend | Implemented incl P1 hide/undo; full-recommendations6/6 actual HTTP/PG + page-error/expiry/revalidation Node; supervisor ranked/friends/pages/cache/hide/undo browser PASS |
| FEED-05 | P0 | Nguồn xếp hạng lỗi/chậm | unit/HTTP + PG stable session/current auth + frontend | Implemented incl P1 hide/undo; full-recommendations6/6 actual HTTP/PG + page-error/expiry/revalidation Node; supervisor ranked/friends/pages/cache/hide/undo browser PASS |
| FEED-06 | P0 | Nội dung đổi sau khi được chọn | unit/HTTP + PG stable session/current auth + frontend | Implemented incl P1 hide/undo; full-recommendations6/6 actual HTTP/PG + page-error/expiry/revalidation Node; supervisor ranked/friends/pages/cache/hide/undo browser PASS |
| FEED-07 | P1 | Không quan tâm/ẩn khỏi đề xuất | unit/HTTP + PG stable session/current auth + frontend | Implemented incl P1 hide/undo; full-recommendations6/6 actual HTTP/PG + page-error/expiry/revalidation Node; supervisor ranked/friends/pages/cache/hide/undo browser PASS |
| MEDIA-01 | P0 | Kiểm tra tệp và quota trước upload | unit provider mock + PG lifecycle/quota + HTTP bytes | Implemented; full-media16/16 + real profile upload suite16/16 + upload retry Node; provider mock, deployment unverified |
| MEDIA-02 | P0 | Upload và gắn vào tài nguyên | unit provider mock + PG lifecycle/quota + HTTP bytes | Implemented; full-media16/16 + real profile upload suite16/16 + upload retry Node; provider mock, deployment unverified |
| MEDIA-03 | P0 | Thay/xóa avatar hoặc cover | unit provider mock + PG lifecycle/quota + HTTP bytes | Implemented; full-media16/16 + real profile upload suite16/16 + upload retry Node; provider mock, deployment unverified |
| MEDIA-04 | P0 | Hủy upload hoặc upload nhiều tệp thất bại một phần | unit provider mock + PG lifecycle/quota + HTTP bytes | Implemented; full-media16/16 + real profile upload suite16/16 + upload retry Node; provider mock, deployment unverified |
| MEDIA-05 | P0 | Lên lịch và chạy cleanup | unit provider mock + PG lifecycle/quota + HTTP bytes | Implemented; full-media16/16 + real profile upload suite16/16 + upload retry Node; provider mock, deployment unverified |
| MEDIA-06 | P0 | Cleanup cạnh tranh attach và khôi phục sau gián đoạn | unit provider mock + PG lifecycle/quota + HTTP bytes | Implemented; full-media16/16 + real profile upload suite16/16 + upload retry Node; provider mock, deployment unverified |
| MEDIA-07 | P0 | Truy cập media của nội dung hạn chế | unit provider mock + PG lifecycle/quota + HTTP bytes | Implemented; full-media16/16 + real profile upload suite16/16 + upload retry Node; provider mock, deployment unverified |
| CROSS-01 | Required | See requirements §11 | HTTP/PG and frontend where relevant | PASS: full-posts audience/profile/batch + full-comments-saved unavailable/search + full-media HTTP bytes after unfriend; frontend relationship revalidation |
| CROSS-02 | Required | See requirements §11 | HTTP/PG and frontend where relevant | PASS: full-comments-saved rejects stale reply after only_me; full-feature-state preserves private drafts and clears them on account change |
| CROSS-03 | Required | See requirements §11 | HTTP/PG and frontend where relevant | PASS: full-posts held user-lock delete-v-comment and delete-v-reaction, source-row/count equality, deleted-state and new-write denial |
| CROSS-04 | Required | See requirements §11 | HTTP/PG and frontend where relevant | Chat retry same message/unread exactly once HTTP/PG PASS |
| CROSS-05 | Required | See requirements §11 | HTTP/PG and frontend where relevant | Chat send-v-unfriend held user locks + old history + new send denial HTTP/PG PASS |
| CROSS-06 | Required | See requirements §11 | HTTP/PG and frontend where relevant | Story expiry before cleanup blocks list/detail/media/views/viewers; cleanup later deletes asset PASS |
| CROSS-07 | Required | See requirements §11 | HTTP/PG and frontend where relevant | Forced DB trigger failure rolls back content/attachments and leaves new uploaded asset orphan-cleanable PASS |
| CROSS-08 | Required | See requirements §11 | HTTP/PG and frontend where relevant | PASS: full-feature-state account-keyed AppShell notifications; deferred unread/initial/page responses aborted, timers/socket/listeners removed; all other caches/drafts/account tests |
| CROSS-09 | Required | See requirements §11 | HTTP/PG and frontend where relevant | PASS: full-comments-saved current-permission notification list redaction; neutral targets; NotificationsPage derives link only from current target (source review) |
| CROSS-10 | Required | See requirements §11 | HTTP/PG and frontend where relevant | PASS: full-media real claim holds post/story/avatar row locks; old uploaded MVCC version becomes expired/eligible, cleanup skips; commit keeps valid resource/media refs; live attached asset retained; parallel cleanup deletes once/lease recovery |
| CROSS-11 | Required | See requirements §11 | HTTP/PG and frontend where relevant | Persisted session page/ranking-to-hydration privacy recheck HTTP/PG PASS; UI relationship revalidation Node PASS |
| CROSS-12 | Required | See requirements §11 | HTTP/PG and frontend where relevant | Between-page unfriend filters content; hydration500 remains error, no false end; UI middlepage error and409 refresh PASS |

## Harness and isolation

The initial G1 integrated baseline remains verified by G1_VERIFICATION.md; full-scope checks are recorded separately here. Tests never read project `.env`, `DATABASE_URL`, original Drizzle config, or remote credentials. `test/support/full-postgres.ts` accepts only explicit `FULL_TEST_PG_URL` on localhost port 54937, allocates a unique per-run schema, and drops only that schema. `test/fixtures/full-baseline.sql` preserves original schema constraints from the user-supplied read-only 0000 migration while removing explicit public qualifiers; refresh_token_hash is added to match baseline schema.ts. Additive feature migrations will be executed only inside that test schema after review for qualification/safety.

Tests will distinguish real PostgreSQL lock/concurrency/rollback proof from repository/provider doubles. Cloudinary writes, remote migrations/seeds, new packages, push and main merge are prohibited. Deployment/provider limitations will be explicit.

## Required cross-cutting regressions

- Pair/user locks precede parent locks. Prove unfriend-vs-comment/reaction/save with actual PostgreSQL, including authorization recheck after lock waits; post edit/delete alone is insufficient.
- Notification list/target previews must not retain private/deleted text.
- Existing public Cloudinary assets must not gain restricted privacy merely because the app returns a URL proxy; reject or migrate securely before granting restricted media.
- Post/comment version conflicts preserve current row; retries cannot duplicate counts/notifications. Tombstones hide author/content.
- Saved search must never match unavailable text/author and reveal hidden records.
- Chat retry/read/reconnect/unfriend races, story server expiry and active-image view rules, and feed current authorization across deterministic sessions need independent coverage.

## Increment log

Earlier pending/failure entries are historical and superseded by the final evidence below.

- Integrated G1 into QA branch with merge f5695ac; resolved report conflict by preserving supervisor evidence. Working tree was clean before merge. Backend contract file/progress not yet available at initial mapping; frontend worker waiting on contracts.
- Initial full-scope matrix/harness: no feature completion or runtime verification claimed yet.

### 2026-11-30 continuation

- Targeted backend run: `FULL_TEST_PG_URL=postgresql://lqdung@127.0.0.1:54937/postgres npm run test:e2e -- --runInBand own-posts api-skeleton friends-feed full-posts full-comments-saved full-infrastructure`: 69 PASS / 1 FAIL, six suites. Sole failure: malformed UUID array in notification target redaction; routed to backend owner. Assertion retained.
- Frontend `node --test test/*.test.mjs`: 9/9 PASS against actual compiled client/hook/store with deterministic lifecycle driver; no browser claim.
- Baseline specs adapt privacy argument, restricted legacy upload 409, implemented delete route, and protected media fixture while preserving assertions.
- CROSS-01/02/03 backend post/comment/save coverage; media and draft UX pending. CROSS-08 post/blob/pagination coverage; chat/saved/comment/notification coverage pending. CROSS-09 backend notification privacy regression now PASS after ee5fd7b; browser pending. Remaining CROSS rows pending.

Browser harness: from backend cwd run `FULL_TEST_PG_URL=postgresql://lqdung@127.0.0.1:54937/postgres node -r ts-node/register test/support/serve-full.ts`. Listens on localhost:4330, CORS localhost:4318. Registers alice/bob/carol@example.test with local fixture password printed at startup; Alice and Bob are friends. SIGINT/SIGTERM closes app and drops only its generated schema. `fixture-cloud.ts` stores original uploaded bytes in memory for managed upload/read/destroy; production Nest/decode/DB/auth remain active. Provider upload/fetch/deletion are mocked and do not verify Cloudinary configuration or delivery. Other full-app tests retain fail-closed provider by default.

- Notification fix ee5fd7b privately consumed as 622cd12: full-comments-saved now PASS 9/9 against actual PG. Browser harness started and actual login + bearer /auth/me PASS.

- G5 actual Nest/auth/decode/PG `full-media`: PASS9/9 against backend ab876f7. Original PNG bytes equal HTTP buffer, correct MIME/length/no-store/Vary; unauth/outsider/tokenVersion; unfriend/privacy revoked both between requests and during provider read; decode truncation/signature rejection; upload/create retry/ownership; arbitrary order; invalid order rollback; quota-before-provider; cancellation/cleanup/live references/expired lease; forced database failure retains old post/attachments and new asset stays unattached. Cloudinary provider remains mocked.
- G5 frontend `managed-media.test.mjs`: PASS4/4 actual compiled hook, covering order/partial retry/abort/limits. No browser claim.
- CROSS-07 backend forced DB rollback now PASS. CROSS-10 live-reference/expired-lease coverage PASS; concurrent attach-v-cleanup still pending.

- G5 extension `full-media` PASS11/11: actual held asset row lock makes attach wait while cleanup skips it; release permits attach and later cleanup retains it. Two simultaneous cleanup callers claim/delete only once (attempts1). CROSS-10 post-attach concurrency proven; avatar/story-specific concurrency still pending.
- Legacy upload adaptations now actual PG/auth/decode (valid PNG/JPEG/WebP, padded exact2/5MiB, provider failure/DB trigger rollback, inactive user during upload, replace/delete and unknown legacy preservation); media-upload + own-posts + api-skeleton PASS66/66 after G5. Own-posts transport tests explicitly double managed lifecycle, which is independently real in full-media.
- G6 full-chat PASS7/7: actual Nest/PG guards/membership, lost-ack retry/unread uniqueness, changed payload conflict, actual user-lock send sequence races, cursor/after, monotonic concurrent reads, unfriend/send serialization/history/retry, Socket.IO WebSocket client handshake/change/typing/presence/member room isolation/forged and wrong-origin rejection, token expiry and per-event DB revocation. Reuses installed frontend socket client; provider UI transport option alignment tested separately next.
- Supervisor reports compiled-browser G2 edit immediate snapshot fix72173e2 PASS (no HMR during mutation), G3 root/reply/delete tombstone/counts PASS, G4 actual save PASS. QA local Node tests do not substitute for those browser checks.

### G7/G8 and complete-suite increment

- Consumed timestamp correction2161f07 and legacy quota correction453d43a privately. Healthy ranking assertion retained and now PASS; raw chat send/history, story created/expires and ranked expires have UTC ISO assertions.
- `full-stories`:6/6 PASS actual auth/decode/PG. Exactly24h server clock; create retry/ownership/purpose; current audiences; GET/image do not record views; true displayed required; concurrent unique view; owner excluded; viewer pagination/total/ownership; server expiry blocks all reads before cleanup; expired asset queues/deletes; unfriend/current permission and owner-idempotent deletion.
- `full-recommendations`:6/6 PASS actual auth/PG. Ranked healthy cold start; persisted deterministic pages despite score/newpost changes; private viewer-bound cursor/expiry; separate friends timeline; page and ranking-time authorization recheck; private hide/current/future/undo after lost access; explicit fallback; injected hydration error remains500 then retry, no false empty/end; invalid rank output fallback.
- Full backend command with both `FULL_TEST_PG_URL` and `G1_TEST_PG_URL` set to dedicated localhost54937/postgres:22 suites/190 tests PASS,0 skipped. Backend unit14 suites/78 tests PASS. Expected injected502/500 logs are assertions of rollback/error behavior.
- Actual HTTP agent cookie roundtrip PASS: login->refresh->me->refresh; forbidden origin403; logout->refresh401. Supervisor identified shared localhost cookie namespace across two fixture ports as likely embedded-browser reload401 cause; production bug not established, final browser reload result pending.
- Frontend full-feature-state7/7 PASS actual production TS through deterministic hook driver: value snapshots/edit/delete/count, private drafts, saved cache stale read and switch, selected chat outside first10 authoritative peer summary/unfriend/read marker/new-count, late chat account response; story image-success+visible+focused/owner/unique view/listener cleanup; recommended middlepage500 retention/409 explicit refresh/relation revalidation without new ranked session. This is not a DOM or compiled-browser renderer.

## Final evidence and boundaries (2026-11-30)

All51 approved P0/P1 UCs above have implementation and scoped independent test evidence; CROSS-01 through12 have actual PostgreSQL and/or production frontend logic evidence. No open reproduced production defect remains. This is local functional verification, not a deployment/provider approval.

- Final backend e2e:22 suites/197 tests PASS,0 skipped, with BOTH `FULL_TEST_PG_URL=postgresql://lqdung@127.0.0.1:54937/postgres` and `G1_TEST_PG_URL` set to that same dedicated cluster. Every test allocates/drops only a unique schema. Unit14 suites/78 tests PASS; backend build PASS. Targeted ESLint for owned updated tests/helpers PASS after strict raw-row/matcher typing and test-provider Promise cleanup.
- CROSS-03: `full-posts` now9/9, including actual held-lock delete-v-comment/reaction with count/source-row equality and write denial after committed deletion.
- CROSS-10: `full-media` now16/16, including the real production claim for each post/story/avatar is paused AFTER it claims a valid uploaded row; its old uploaded MVCC version becomes expired and demonstrably cleanup-eligible while the lock remains held; cleanup claims0/destroys0, commit succeeds, actual resource references and readable media/profile survive later cleanup. Other tests prove live reference retention and two cleanup callers claim exactly once. Reverse UUID create selection and multipart image/video preserve order; video HTTP bytes equal source; authoritative provider storage key; unknown legacy bytes conflict until complete managed replacement.
- CROSS-08: deferred notification unread/initial-list/more-page responses are aborted on account-keyed AppShell subtree removal. Actual provider removes socket handlers/focus/visibility listeners/timer, disconnects; resolving old responses cannot alter new account's empty inbox/unread count. Other snapshot/chat/saved/blob/private-draft tests remain PASS.
- Frontend new state test9/9; full Node suite22/22 PASS (actual production TS and deterministic hook/effect driver; not React DOM). The driver now handles optional effect deps and stable callback memoization; timer globals are supplied for feed discovery changec50cbb6. Actual ChatRealtimeProvider transport/token-refresh/account-disconnect/cleanup assertions complement real Socket.IO clients in full-chat.
- Supervisor independently verified earlier complete backend190/190, unit78/78 and frontend20/20 before final gap additions, and actual compiled-browser flows: postcreate/edit immediate card update (no HMR during assertion), saved persists after navigation, comments root/reply count2 and root tombstone/reply count1, protected only_me image blob exactSHA256, chat send/incoming reply with connected status, story create/image/caption/owner0 selfviews/delete strip removal, ranked10+4=14unique stableprefix/no fallback, Friends refresh7Bob/noCarol, mode switch restores14 ranked items, hide removes then undo new session restores. These are supervisor-reported browser observations, not worker3-generated browser screenshots.
- Refresh/reload browser proof is confirmed: with other localhost browser logins held, loginAlice4330 -> explicit `/auth/refresh`200 -> full `/home` navigation restores authenticated composer. Earlier401 arose from shared localhost `/auth` cookies overwritten by a second fixture server/DB on another port, not a remaining app/policy defect. HTTP agent independently verifies rotation/logout/CSRF origin rejection. No browser cookies were inspected.

Deployment/verification boundaries:

- Cloudinary upload/read/delete are deliberately replaced by original-byte in-memory fixture storage in integration/browser tests. Actual authenticated provider delivery/configuration/CDN behavior, real credentials, remote migrations and provider deletes were not exercised or authorized. They remain deployment verification work, not a claimed PASS.
- Cleanup batch/lease/retry code and CLI are implemented/tested locally; deployment scheduler wiring and an unattended production run were not installed or run. Required ffmpeg/ffprobe/ImageMagick validation ran locally; deployment binaries/timeouts still require operational verification.
- Active/focused-tab image-view logic is exercised against production StoryViewer code with deterministic visibility/focus/load events; owner/self/uniqueness and expiry are proven by PG. A real background OS tab/device scenario and multiple physical devices were not independently exercised. UI selected-thread>10/read-marker/unfriend/new-message indicator is logic-tested; browser screenshot coverage is limited to supervisor flows listed above.
- No P2 direct signed upload, archive/restore, new dependencies, remote DB/provider writes, push or main merge was performed. QA-only handoff commits contain tests/fixtures/helpers and this ledger; developer cherry-picks are separate and excluded from QA handoff.

- Strengthened CROSS-10 boundary16/16 PASS: test-only spy calls original ManagedMediaService.claim, pauses after actual UPDATE/row lock, explicitly observes old uploaded version with available_until < DBclock, and exercises actual concurrent cleanup before allowing post/story/avatar commit. The earlier future-expiry lock test remains retention coverage only and is not the eligible-race proof. No production code changed.

## Supervisor final integration verification (2026-11-30)

Verified on `integration/orange-complete`, including final UI styling and final QA additions:

- Independent complete PostgreSQL e2e run: 22 suites, 197/197 tests, zero skipped; backend unit: 14 suites, 78/78 tests; backend build PASS.
- Independent frontend Node suite: 22/22 PASS. The final CSS integration initially exposed a missing stylesheet mock in CROSS-08; QA fixed the test import in 8658f2f, integrated as 8305750, and supervisor reran the complete frontend suite successfully.
- Independent frontend production build, Oxlint and locale/theme parity checks PASS. ESLint of all 44 changed backend source TypeScript files PASS after the formatting-only 9c2c61f fix, integrated as 3a6b878. No functional production changes followed the complete backend run.
- Backend and frontend developer production-source parity reviewed. All three workers reported DONE; separate worktrees and terminals retained for inspection. Temporary fixture servers, preview servers and dedicated temporary PostgreSQL cluster stopped after verification.
- All approved P0/P1 implementation is integrated locally; provider/deployment/physical-device verification boundaries above still apply. No push, main merge, remote migration or deployment performed.
