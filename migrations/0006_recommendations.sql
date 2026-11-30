CREATE TABLE feed_hidden_posts (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(user_id,post_id)
);
CREATE TABLE feed_rank_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 mode text NOT NULL CHECK(mode IN ('ranked','fallback')),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '30 minutes'
);
CREATE INDEX feed_rank_sessions_expiry_idx ON feed_rank_sessions(expires_at);
CREATE TABLE feed_rank_items (
 session_id uuid NOT NULL REFERENCES feed_rank_sessions(id) ON DELETE CASCADE,
 position integer NOT NULL CHECK(position>=0),post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 PRIMARY KEY(session_id,position),UNIQUE(session_id,post_id)
);
