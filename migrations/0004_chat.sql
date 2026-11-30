CREATE TABLE chat_conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_low uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 user_high uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 next_sequence integer NOT NULL DEFAULT 0 CHECK(next_sequence>=0),
 low_read_sequence integer NOT NULL DEFAULT 0 CHECK(low_read_sequence>=0),
 high_read_sequence integer NOT NULL DEFAULT 0 CHECK(high_read_sequence>=0),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(user_low,user_high), CHECK(user_low<user_high)
);
CREATE TABLE chat_messages (
 id uuid PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
 sender_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 content text NOT NULL CHECK(length(btrim(content)) BETWEEN 1 AND 5000),
 sequence integer NOT NULL CHECK(sequence>0),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(conversation_id,sequence)
);
CREATE INDEX chat_conversations_low_updated_idx ON chat_conversations(user_low,updated_at,id);
CREATE INDEX chat_conversations_high_updated_idx ON chat_conversations(user_high,updated_at,id);
CREATE INDEX chat_messages_sender_created_idx ON chat_messages(sender_id,created_at);
