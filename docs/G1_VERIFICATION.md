# G1 FRIEND-01…04 verification

Worker 3 QA; 2026-11-29. Approved requirements in `DE_XUAT_LUONG_NGHIEP_VU_UC.md` take precedence over stale pending text.

Scope: tests and this report only. Production reviewed/tested: worker 1 commits `e86acdf46715611e881ef4b61ff6116883772f42` and `f6b9560b6d81fb5a133a8b400d5081865be2d94b`. Private integration copies are `ee65261` and `6940bc0`; do not cherry-pick those as QA changes. Initial QA-only commit: `b185fb5` (complete SHA in handoff). Follow-up QA-only commit contains final fixture corrections, original-suite adaptations, SQL tests, PostgreSQL tests and this report.

## Evidence

Baseline `aeed2a4`: backend build PASS, unit 13 suites/70 tests PASS, e2e 13 suites/125 tests PASS.

New lifecycle regressions initially failed on baseline's 501 reject/unfriend. One initial cancellation fixture lacked legacy repository mocks (500); that was a test-double incompatibility, not a production defect. First BE increment: 8/11 lifecycle tests PASS; cooldown/send-retry intentionally awaited second increment; the third failure was the inconsistent fixture described below. Second increment: 11/11 lifecycle tests PASS; full e2e 15 suites/142 tests PASS, including eight real PostgreSQL tests. After schema isolation revision, PostgreSQL suite ran twice on the same cluster: 8/8 PASS both times, with own schemas dropped.

Final checks (including added accept-retry versus unfriend and latest-rejection SQL assertions):

- `npm test -- --runInBand`: PASS, 14 suites / 78 tests.
- `npm run build`: PASS.
- `G1_TEST_PG_URL=postgresql://lqdung@127.0.0.1:54937/postgres npm run test:e2e -- --runInBand`: PASS, 15 suites / 143 tests.
- Targeted `npx eslint` on all five changed TS specs: PASS.
- `git diff --check`: PASS.

The original friend-request suite keeps ownership, self/missing-user, terminal-state, notification, transaction-ordering and response-envelope assertions. It now mocks `findRequest`, `findPendingPair`, `findRejectedRequest`, checks conditional cancellation transitions, and tests approved outgoing retry success without side effects. API skeleton retains authentication coverage for reject/unfriend and removes their obsolete 501 expectations; successful HTTP/envelope behavior is covered by the new lifecycle suite.

## What each test layer establishes

`test/g1-lifecycle.e2e-spec.ts` boots the real app with isolated repository and notification doubles. Eleven tests cover recipient ownership, rejected retry, terminal conflict, symmetric unfriend retry, exact 24h boundary, reverse invitation, cancellation without cooldown, fresh request identities/history, outgoing/accept retry dedup, stale reject/accept/unfriend behavior. This proves HTTP guard/transport/envelope and service orchestration; double-maintained edges do not prove database deletion or locks.

`src/modules/friends/repositories/friends.repository.spec.ts` executes the real Drizzle SQL compiler through a local callback. Eight assertions cover stable UUID lock order and `NO KEY UPDATE`, active-user predicate, symmetric single DELETE, request `FOR UPDATE`, expected-status UPDATE, symmetric INSERT, bidirectional pending lookup, and latest same-direction rejection. These prove generated query contracts, not database concurrency.

`test/g1-postgres.e2e-spec.ts` opts in only through `G1_TEST_PG_URL`, validates the dedicated localhost port/database, and never reads `DATABASE_URL` or project env. Each run creates a random `g1_qa_*` schema, sets connection `search_path`, truncates only those fixtures, and drops only that schema afterward. Minimal schema follows checked-in users fields used by queries, request enum/FKs/checks/directional pending uniqueness, and symmetric friendship PK/FKs/checks. No app migrations, seeds or remote connection are used.

Nine integration cases exercise production `FriendsService` and `FriendsRepository` with real PostgreSQL transactions, up to eight connections, and a held user-row lock barrier. The barrier waits for both operations to appear as PostgreSQL Lock waits before releasing them. Cases cover opposite sends, same-direction retry, accept-vs-reject, accept-vs-cancel, concurrent accept retry, concurrent unfriend retry/stale accept/fresh invitation, accepted retry-vs-unfriend/read consistency, rollback on notification failure, stored cooldown and fresh lifecycle after cancel. Notification service is mocked: call dedup and rollback of friendship/request writes are verified, not real notification-table dedup/publishing.

## Fixture finding and remaining limits

Initial unfriend test incorrectly combined a pending request with manually created friendship edges. First deletion removed both edges, but retry saw the still-pending request and returned 409. The corrected normal lifecycle fixture has accepted history. Real legacy data containing both pending requests and friendship rows remains an inconsistent-state case: unfriend can expose the surviving pending request, and retry conflicts. No migration/audit/repair was authorized or performed. This is documented rather than represented as a normal retry failure or silently hidden.

The local tests establish pair-lock serialization for the exercised operations on PostgreSQL 17/current schema, not exhaustive race/model proof. No remote DDL/data audit, deployed multi-instance test, real notification persistence, full authenticated browser-to-backend session, post/media privacy after unfriend, or chat permission test was run. Relationship status, `areFriends` and both counts are verified after the real unfriend race. Existing posts/feed suites pass, but that is not a new cross-feature real-DB privacy proof.

UI evidence supplied by supervisor, not executed by worker 3: first UI commit `325756f04dfdb3cf261f3edbb6912cb1fde57221` rendered reject/unfriend against isolated fake API at ports 4318/4319. Reject removed incoming row with exactly one POST; cancelling confirmation preserved friend with zero DELETE; confirming removed friend with one DELETE. Supervisor subsequently reported final UI commit `df7a7d9` build/lint/locales PASS and browser reject, confirmation cancellation, confirmed unfriend, cooldown alert surviving refresh, and HTML in server messages rendered as plain text PASS. These are supervisor results, not independently executed by worker 3 or full backend integration. Source review confirmed disabled/loading guards and confirmation before unfriend.

## Reproduce locally

Run as an ordinary user with PostgreSQL 17 binaries already installed. No package installation is needed. Use an unused port; this suite intentionally accepts only port 54937 to prevent accidental execution elsewhere.

```sh
# From any directory: make an empty temporary cluster (actual QA directory shown below).
G1_PG_DIR=$(mktemp -d /tmp/orange-g1-qa-pg.XXXXXX)
/usr/lib/postgresql/17/bin/initdb -D "$G1_PG_DIR/data" -A trust --no-locale > "$G1_PG_DIR/init.log"
/usr/lib/postgresql/17/bin/pg_ctl -D "$G1_PG_DIR/data" -l "$G1_PG_DIR/server.log" -o "-h 127.0.0.1 -p 54937 -k $G1_PG_DIR" -w start

# From orange-social-be; replace lqdung with the initdb user on another machine.
G1_TEST_PG_URL=postgresql://lqdung@127.0.0.1:54937/postgres npm run test:e2e -- --runInBand g1-postgres
# Repeat the same command: random schemas permit repeated runs on this cluster.
# Without G1_TEST_PG_URL, the DB suite is explicitly skipped.

/usr/lib/postgresql/17/bin/pg_ctl -D "$G1_PG_DIR/data" -m fast -w stop
```

Worker 3 used `/tmp/orange-g1-qa-pg.MDZdHN`; supervisor can restart it with:

```sh
/usr/lib/postgresql/17/bin/pg_ctl -D /tmp/orange-g1-qa-pg.MDZdHN/data -l /tmp/orange-g1-qa-pg.MDZdHN/server.log -o '-h 127.0.0.1 -p 54937 -k /tmp/orange-g1-qa-pg.MDZdHN' -w start
# Run the opt-in test command above, then stop:
/usr/lib/postgresql/17/bin/pg_ctl -D /tmp/orange-g1-qa-pg.MDZdHN/data -m fast -w stop
```

The first pre-revision run left minimal fixture tables in this dedicated cluster's public schema. Revised tests never use those objects; all test writes are scoped to their generated schema. No remote/project data is present. The temporary cluster is stopped at handoff; its data directory is retained for supervisor reproduction.

## Supervisor verification on integration branch

After integrating all three workers into `integration/orange-g1`, the supervisor independently reran backend unit tests (14 suites / 78 tests PASS), the entire e2e suite with the isolated PostgreSQL URL (15 suites / 143 tests PASS, including all nine PostgreSQL cases), backend build, targeted backend ESLint for all changed TS files, frontend build, frontend lint, locale/theme checks and `git diff --check` (all PASS). Temporary PostgreSQL and UI fixture/dev servers were stopped afterward. No remote database, push or main merge was performed.

The final UI commit was exercised in the Paradev browser using an isolated fake API: reject removes the pending invitation, cancelling unfriend leaves it unchanged, confirming unfriend removes the friend, and a cooldown conflict remains visible after relationship refresh. A fixture message containing HTML was displayed as literal text. This checks browser behavior independently of the backend; a complete browser-to-real-backend authenticated flow remains untested. Font requests from the reused symlinked node_modules were blocked by Vite's dev filesystem allowlist, so these checks establish behavior rather than final typography/visual acceptance. The production frontend build succeeds.

Exactly three Codex workers were used, all GPT-6.1-Sol / medium. Developer ownership was backend production vs frontend production; debugger/tester owned backend tests/report. QA received developer increments before the developers finished their full assignments. The supervisor requested one UI revision (cooldown feedback and stale target data) and one QA revision (repeatable isolated schemas); both verified. Worker branches and terminals remain available for inspection. G2–G9 are outside this completed G1 slice.
