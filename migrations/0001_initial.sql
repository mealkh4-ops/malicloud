PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS people (
 id INTEGER PRIMARY KEY AUTOINCREMENT, full_name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
 national_id_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin')),
 is_admin INTEGER NOT NULL DEFAULT 0, must_change_password INTEGER NOT NULL DEFAULT 1,
 active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, event_date TEXT NOT NULL,
 default_amount INTEGER NOT NULL DEFAULT 0, description TEXT DEFAULT '', is_legacy INTEGER NOT NULL DEFAULT 0,
 active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS events_single_legacy_idx ON events(is_legacy) WHERE is_legacy=1;
CREATE TABLE IF NOT EXISTS debts (
 id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL REFERENCES people(id),
 event_id INTEGER NOT NULL REFERENCES events(id), amount INTEGER NOT NULL CHECK(amount>=0),
 paid_amount INTEGER NOT NULL DEFAULT 0 CHECK(paid_amount>=0), note TEXT DEFAULT '',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(person_id,event_id), CHECK(paid_amount<=amount)
);
CREATE INDEX IF NOT EXISTS debts_person_idx ON debts(person_id);
CREATE INDEX IF NOT EXISTS debts_event_idx ON debts(event_id);
CREATE TABLE IF NOT EXISTS sessions (
 id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
 expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS login_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL REFERENCES people(id), logged_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS login_history_logged_idx ON login_history(logged_at DESC);
INSERT INTO events(title,event_date,default_amount,description,is_legacy,active)
SELECT 'بدهی گذشته','1900-01-01',0,'بدهی مربوط به سال‌های گذشته',1,1
WHERE NOT EXISTS (SELECT 1 FROM events WHERE is_legacy=1);
