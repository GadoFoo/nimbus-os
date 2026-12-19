-- Nimbus Movies API cache. Everything here is a copy of provider data with a fetch time, so it can be
-- refreshed and purged: TMDB's terms allow caching its data for at most 6 months (the cron purges at 150 days).
CREATE TABLE entries (
  key      TEXT PRIMARY KEY,          -- e.g. "movie:550", "list:trending:1", "search:alien:1", "genres"
  kind     TEXT NOT NULL,             -- movie | list | search | genres | discover | sources
  body     TEXT NOT NULL,             -- normalized JSON (never raw provider responses)
  provider TEXT NOT NULL,             -- adapter that produced it, e.g. "tmdb"
  fetched  INTEGER NOT NULL,          -- unix seconds
  expires  INTEGER NOT NULL           -- unix seconds; after this it is refreshed on the next request
);
CREATE INDEX entries_fetched ON entries (fetched);
CREATE INDEX entries_kind_expires ON entries (kind, expires);
