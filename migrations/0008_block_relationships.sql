-- Only the first block in a pair holds the relationships suspended by that block.
ALTER TABLE user_blocks ADD COLUMN IF NOT EXISTS prior_relationships jsonb;
