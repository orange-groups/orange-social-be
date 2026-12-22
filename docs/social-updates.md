# Friend changes, recommendations and chat delivery

Deploy the backend before updating the UI. These changes reuse the existing tables and migrations. They require no new environment variables.

## Refreshing relationships

The recipient of a pending request can call `POST /friends/requests/:requestId/reject`. The sender can withdraw it with `DELETE /friends/requests/:requestId`. Either friend can call `DELETE /friends/:userId` to remove both friendship rows.

After an actual transition commits, the notification gateway emits `friends:changed` to the other account's authenticated room on `/notifications/socket.io`. This event has no payload and creates no inbox entry. Clients fetch current permissions again. A retry of the same completed transition sends no second event.

`POST /posts/lookup` accepts an optional boolean `friendsOnly` alongside the ordered batch of up to 50 IDs. When true, the server also requires current friendship with each post author. Omit this flag on ranked feeds and saved lists, where visible public posts are still valid.

## Discovering new recommendations

`GET /feed/recommended` now returns a `sessionId` even when the page has no continuation cursor. Keep the cursor for pagination. While the ranked tab is active, query `GET /feed/recommended/:sessionId/updates` with the same account. The response data contains `hasNewPosts`, a boolean indicating newer visible posts by other users, excluding hidden posts. The check does not write ranking rows. HTTP 409 means the session is unavailable and the client should offer a refresh.

## Sending a message

Emit `chat:send` on the authenticated `/chat` namespace with `receiverId`, a UUID v4 `requestId` and trimmed `content`. The acknowledgement is the persisted message. When no acknowledgement arrives within five seconds, retry over `POST /chat/messages` with identical data. The message ID equals the request ID. Cancel pending retries when the account changes.

## Local checks

The PostgreSQL suites use a disposable instance on 127.0.0.1 port 54937 and isolated schemas. Set `FULL_TEST_PG_URL` and `G1_TEST_PG_URL` only for that instance. Install UI dependencies in the sibling orange-social-ui checkout for the Socket.IO tests. Put ImageMagick (magick and identify), FFmpeg and FFprobe on PATH for media and story tests.

Run `npm run test:e2e -- --runInBand`. The relevant suites include g1-lifecycle, g1-postgres, full-recommendations, full-chat, full-stories and full-comments-saved. External cloud storage is replaced with a test provider.
