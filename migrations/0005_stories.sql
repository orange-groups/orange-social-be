ALTER TABLE stories ADD COLUMN IF NOT EXISTS create_fingerprint text;
CREATE INDEX stories_active_created_idx ON stories(created_at,id) WHERE deleted_at IS NULL;
