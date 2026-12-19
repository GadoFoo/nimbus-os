-- Nimbus Social schema. Apply with:
--   npx wrangler d1 migrations apply nimbus-social --remote      (production)
--   npx wrangler d1 migrations apply nimbus-social --local       (local dev)
-- D1 enforces foreign keys, so deleting a user removes their sessions, reviews, messages and blocks.

CREATE TABLE users (
  id           INTEGER PRIMARY KEY,
  username     TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  ukey         TEXT    NOT NULL UNIQUE,          -- lookalike-folded username ("J0hn" -> "john"): blocks impersonation
  display_name TEXT    NOT NULL,
  pass         TEXT    NOT NULL,                 -- pbkdf2-sha256$iterations$salt$hash (never the password)
  avatar       TEXT    NOT NULL DEFAULT '{}',    -- preset avatar: {"h":hue,"g":glyph}
  avatar_img   BLOB,                             -- optional uploaded picture (<= 48 KB, PNG/JPEG/WebP)
  avatar_ver   INTEGER NOT NULL DEFAULT 0,
  bio          TEXT    NOT NULL DEFAULT '',
  created      INTEGER NOT NULL,
  last_seen    INTEGER NOT NULL DEFAULT 0,
  online       INTEGER NOT NULL DEFAULT 0,
  strikes      INTEGER NOT NULL DEFAULT 0,       -- moderation: content blocked by the filter
  muted_until  INTEGER NOT NULL DEFAULT 0        -- moderation: can't post until this time (seconds)
);

CREATE TABLE sessions (
  id       TEXT    PRIMARY KEY,                  -- SHA-256 of the cookie token (the token itself is never stored)
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created  INTEGER NOT NULL,
  expires  INTEGER NOT NULL,
  remember INTEGER NOT NULL DEFAULT 0,
  seen     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expires ON sessions(expires);

CREATE TABLE rate (
  k     TEXT    PRIMARY KEY,
  n     INTEGER NOT NULL,
  reset INTEGER NOT NULL
);

CREATE TABLE reviews (
  id      INTEGER PRIMARY KEY,
  app     TEXT    NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating  INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body    TEXT    NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  reports INTEGER NOT NULL DEFAULT 0,
  hidden  INTEGER NOT NULL DEFAULT 0,            -- hidden automatically after 3 reports from different users
  UNIQUE (app, user_id)
);
CREATE INDEX reviews_app ON reviews(app, hidden, updated DESC);

CREATE TABLE reports (
  id       INTEGER PRIMARY KEY,
  kind     TEXT    NOT NULL CHECK (kind IN ('review', 'user', 'message')),
  target   INTEGER NOT NULL,
  reporter INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason   TEXT    NOT NULL,
  note     TEXT    NOT NULL DEFAULT '',
  created  INTEGER NOT NULL,
  status   TEXT    NOT NULL DEFAULT 'open',
  UNIQUE (kind, target, reporter)
);
CREATE INDEX reports_open ON reports(status, kind, created);

-- One conversation per pair of users, a < b. Per-user read position and "delete for me" point.
CREATE TABLE convs (
  id        INTEGER PRIMARY KEY,
  a         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_msg  INTEGER NOT NULL DEFAULT 0,
  updated   INTEGER NOT NULL,
  a_read    INTEGER NOT NULL DEFAULT 0,
  b_read    INTEGER NOT NULL DEFAULT 0,
  a_cleared INTEGER NOT NULL DEFAULT 0,
  b_cleared INTEGER NOT NULL DEFAULT 0,
  UNIQUE (a, b),
  CHECK (a < b)
);
CREATE INDEX convs_a ON convs(a, updated DESC);
CREATE INDEX convs_b ON convs(b, updated DESC);

CREATE TABLE messages (
  id      INTEGER PRIMARY KEY,
  conv    INTEGER NOT NULL REFERENCES convs(id) ON DELETE CASCADE,
  sender  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    TEXT    NOT NULL DEFAULT 'text',       -- text | invite
  body    TEXT    NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX messages_conv ON messages(conv, id);
CREATE INDEX messages_sender ON messages(sender, created);

CREATE TABLE blocks (
  blocker INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY (blocker, blocked)
);
CREATE INDEX blocks_blocked ON blocks(blocked);

-- Lobby listing. The GameRoom Durable Object owns the real state and keeps this row current.
CREATE TABLE rooms (
  code      TEXT    PRIMARY KEY,
  game      TEXT    NOT NULL,
  public    INTEGER NOT NULL,
  host      INTEGER NOT NULL,
  host_name TEXT    NOT NULL,
  players   INTEGER NOT NULL DEFAULT 0,
  max       INTEGER NOT NULL,
  status    TEXT    NOT NULL DEFAULT 'waiting',  -- waiting | playing | finished
  created   INTEGER NOT NULL,
  updated   INTEGER NOT NULL
);
CREATE INDEX rooms_list ON rooms(public, game, status, updated DESC);
