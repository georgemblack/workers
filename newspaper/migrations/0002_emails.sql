-- Newsletters and articles that the mailman worker found in the inbox. Each
-- one goes into the next newspaper, and then it is deleted.
CREATE TABLE emails (
  -- The Fastmail email ID, so that one email is stored only one time.
  id TEXT PRIMARY KEY,
  sender TEXT NOT NULL,
  subject TEXT NOT NULL,
  html TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
