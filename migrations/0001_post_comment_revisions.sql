-- Additive migration; apply only to a reviewed database. Never run by application startup.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE comments ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE comments ADD COLUMN IF NOT EXISTS reply_to_id uuid REFERENCES comments(id) ON DELETE SET NULL;
