# Signed browser upload verification

> These results predate the retirement of Stories. Current upload purposes are listed in the [upload contract](DIRECT_UPLOAD_CONTRACT.md).

QA scope: backend tests and fixture providers, frontend test harness, this document.
No provider credentials or external upload requests are used. PostgreSQL tests create
and drop only unique schemas on the explicitly configured local test cluster.

## Adversarial plan (recorded before implementation)

- Authenticate prepare/complete and derive owner from session; reject forged owners,
  foreign IDs, arbitrary URLs and extra completion metadata.
- Reserve quotas before signing; verify actual provider bytes, resource type,
  delivery type, format and dimensions independently of browser declarations.
- Complete only the reserved key; retain idempotent completion and attach retries.
- Exercise cancellation, expiry, reissue and cleanup while an issued signature
  remains valid, including uploads arriving after cancellation.
- Keep attachment ordering, private post/story reads, atomic avatar/cover replacement,
  profile public delivery and rollback behavior.
- Prove new prepare/complete/claim flows work with decoder invocation forced to fail.
- Browser sends signed fields directly to Cloudinary without app Authorization or
  cookies; forwards abort; retries missing acknowledgements without duplicate assets;
  rejects stale results after account switch.

## Commands

```sh
cd orange-social-be
npm test -- --runInBand
FULL_TEST_PG_URL=postgresql://lqdung@127.0.0.1:54937/postgres \
G1_TEST_PG_URL=postgresql://lqdung@127.0.0.1:54937/postgres \
npm run test:e2e -- --runInBand
cd ../orange-social-ui
node --test test/*.test.mjs
```

## Evidence

Baseline: backend unit **78/78**, real PostgreSQL e2e **197/197**, frontend **22/22**.
The first integrated full regression passed **84/84 unit**, **225/225 e2e** and
**28/28 frontend**. Final regression including positive video and legacy profile cleanup: **84/84 unit**,
**227/227 PostgreSQL e2e (23 suites)**, **28/28 frontend**. No production bugs found.

| Boundary | Executable evidence |
| --- | --- |
| Real SDK signature | `cloudinary-direct.service.spec.ts`: independent SHA1 recomputation of fixed fields, credential exclusion, pinned endpoint, metadata lookup failure, authenticated image/video/raw cleanup, signed profile delivery |
| Untrusted browser data | `direct-upload.e2e-spec.ts`: forged owners/URLs, foreign IDs, completion metadata, byte spoofing, actual type/format/dimensions/animation and video duration limits |
| Reservation lifecycle | Same HTTP suite: prepare identity conflicts, concurrent minute quota, daily count/byte quota, missing-metadata retry, idempotent completion, fixed signature timestamp, expiry/reissue denial, cancellation during lookup, cleanup horizon and late upload |
| Claims and privacy | Same HTTP suite: decoder forced unavailable with empty PATH; post/story claims and protected content; positive video completion and `[video,image]` order/type/bytes; foreign-reader denial |
| Profiles | Same HTTP suite: signed public avatar/cover fields, foreign claim rejection, atomic rollback, detached direct cleanup after signature horizon, legacy public cleanup preserving direct authenticated replacement |
| Browser transport | `direct-upload.test.mjs`: no app Authorization/cookies, signed FormData, abort and late-success rejection, forged destinations, lost acknowledgement/overwrite refusal, completion retry without duplicate acknowledged upload, profile JSON claim retry |
| Existing behavior | Entire baseline suite retained, including account switch, attachment order, claims, cleanup locks, legacy multipart and privacy regressions |

Only fixture metadata and fixture bytes are used for direct provider objects. These
checks validate application protocol and SDK configuration; they do not perform a
live Cloudinary upload, establish provider billing limits, or prove decoding of
arbitrary file contents. Animation rejection depends on provider metadata fields.
Frontend tests use the existing deterministic Node hook harness, not a browser DOM.

Backend and frontend builds, targeted ESLint for all QA TypeScript, frontend lint,
and locale checks pass. Vite retains the existing large-chunk warning.

Consumed production commits (do not transplant these from the QA branch):
`66b1f75b1d63fc07c76ad95a69c4bda89a3a93f3`,
`141620a02ee6a3c2f582464d722b8ddf179e4be7`,
`b94171b2f960fd47268c2102f3983ea472154452`.

QA commits, in order: initial verification plan `d94b531`, frontend boundary tests
`864a233`, backend fixture/lifecycle/SDK tests `3a832ca`, and the final addendum
commit containing this completed record. Only these QA commits belong in the QA handoff.

## Provider contract reference

Cloudinary's [authentication signatures](https://cloudinary.com/documentation/authentication_signatures)
and [Upload API](https://cloudinary.com/documentation/image_upload_api_reference)
are the reference for signed fields and provider signature validity. Application
expiry must not be treated as revocation of a still-valid provider signature.

## Supervisor final verification

The supervisor independently ran the complete suite in the two standalone release
worktrees before committing: backend 84 unit tests (15 suites), 227 PostgreSQL e2e
tests (23 suites, zero skipped), frontend 28 Node tests, both production builds,
frontend lint/locales and ESLint of all nine changed backend TypeScript files PASS.
Production/test file contents were checked against the integrated worker results.
The verification report was relocated into the standalone backend repository.
No deployment, push, live Cloudinary operation or remote migration was performed.
