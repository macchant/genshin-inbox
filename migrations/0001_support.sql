CREATE TABLE tickets (
  id TEXT PRIMARY KEY NOT NULL,
  code_hash TEXT UNIQUE,
  player_name TEXT NOT NULL,
  uid TEXT NOT NULL,
  topic TEXT NOT NULL,
  message TEXT NOT NULL,
  contact_method TEXT NOT NULL DEFAULT '',
  sender_type TEXT NOT NULL DEFAULT 'web',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','replied','resolved')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ticket_updates ON tickets(updated_at DESC, id DESC);
CREATE INDEX ticket_queue ON tickets(status, updated_at DESC);
CREATE INDEX ticket_player ON tickets(uid);

CREATE TABLE replies (
  id TEXT PRIMARY KEY NOT NULL,
  ticket_id TEXT NOT NULL REFERENCES tickets(id),
  author TEXT NOT NULL CHECK(author IN ('player','support')),
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX conversation ON replies(ticket_id, created_at);
CREATE TABLE sessions (digest TEXT PRIMARY KEY NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX expiration ON sessions(expires);
