CREATE TABLE IF NOT EXISTS chat_devices (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key text NOT NULL,
  label text NOT NULL,
  approved_by uuid REFERENCES chat_devices(id),
  approval text,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (user_id, public_key),
  CHECK ((approved_by IS NULL) = (approval IS NULL))
);
ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS chat_device_id uuid REFERENCES chat_devices(id);
CREATE TABLE IF NOT EXISTS chat_device_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL UNIQUE REFERENCES auth_sessions(id) ON DELETE CASCADE,
  public_key text NOT NULL,
  label text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes',
  proven boolean NOT NULL DEFAULT false
);
