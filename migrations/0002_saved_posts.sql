CREATE TABLE saved_posts (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(user_id,post_id)
);
CREATE INDEX saved_posts_user_created_idx ON saved_posts(user_id,created_at DESC,post_id DESC);
