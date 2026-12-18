-- For a fresh baseline only. Existing managed-media installations already have these fields.
ALTER TABLE stories ADD COLUMN IF NOT EXISTS caption text;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS create_fingerprint text;
CREATE INDEX IF NOT EXISTS stories_active_created_idx ON stories(created_at,id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS media_assets (
  id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK(purpose IN ('post','story','avatar','cover')),
  type media_type NOT NULL, state text NOT NULL CHECK(state IN ('uploading','uploaded','attached','queued','deleting','deleted','error')),
  storage_key text NOT NULL UNIQUE, provider_url text, format text NOT NULL,
  bytes integer NOT NULL CHECK(bytes>0), digest text NOT NULL, parent_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), available_until timestamptz NOT NULL,
  lease_until timestamptz, attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0), error_code text
);
CREATE INDEX IF NOT EXISTS media_assets_cleanup_idx ON media_assets(state,available_until);
CREATE INDEX IF NOT EXISTS media_assets_owner_created_idx ON media_assets(owner_id,created_at);
