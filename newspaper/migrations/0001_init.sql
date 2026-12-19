-- The RSS and Atom feeds that go into the newspaper. Times are UTC, in
-- milliseconds since 1970.
--
-- The worker keeps no record of which articles it sent. Each evening it takes
-- the articles from the last 24 hours, so a feed's state is not necessary.
CREATE TABLE feeds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- The feed's own URL (after discovery from a web page, if necessary).
  url TEXT NOT NULL UNIQUE,
  -- The feed's title, read from the feed when you add it.
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
