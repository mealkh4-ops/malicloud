CREATE TABLE IF NOT EXISTS soroush_bot_links (
  chat_id TEXT PRIMARY KEY,
  person_id INTEGER REFERENCES people(id) ON DELETE CASCADE,
  pending_phone TEXT,
  flow_step TEXT,
  flow_expires_at TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS soroush_bot_links_person_idx ON soroush_bot_links(person_id);
CREATE TABLE IF NOT EXISTS soroush_bot_updates (
  update_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
