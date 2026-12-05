-- Conventions:
--  - Tokens are whole numbers.
--  - Shares are stored in millionths ("micro-shares"), so 1.5 shares is 1500000.
--  - Times are UTC, in milliseconds since 1970.

-- One row per kid. `cash` and `micro_shares` are running totals, updated in the
-- same transaction as each ledger row. The CHECKs stop any change that would
-- take a kid below zero.
CREATE TABLE kids (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  allowance INTEGER NOT NULL DEFAULT 0 CHECK (allowance >= 0),
  cash INTEGER NOT NULL DEFAULT 0 CHECK (cash >= 0),
  micro_shares INTEGER NOT NULL DEFAULT 0 CHECK (micro_shares >= 0),
  created_at INTEGER NOT NULL
);

-- Every change to a kid's tokens or shares. Rows are only ever added.
--   type: paycheck | deposit | withdrawal | adjustment | buy | sell
--   tokens / micro_shares: the change, positive or negative
--   price: share price used, for buys and sells
CREATE TABLE ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kid_id INTEGER NOT NULL REFERENCES kids (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  type TEXT NOT NULL,
  tokens INTEGER NOT NULL DEFAULT 0,
  micro_shares INTEGER NOT NULL DEFAULT 0,
  price REAL,
  note TEXT,
  paycheck_id INTEGER REFERENCES paychecks (id) ON DELETE CASCADE
);
CREATE INDEX idx_ledger_kid ON ledger (kid_id, id);

-- The chore catalog.
CREATE TABLE chores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  pay INTEGER NOT NULL CHECK (pay >= 0),
  created_at INTEGER NOT NULL
);

-- Each chore a kid did. The description and pay are copied in, so editing the
-- catalog later doesn't change history. `paycheck_id` stays empty until the
-- chore is paid; until then the row can be edited or deleted.
CREATE TABLE chore_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kid_id INTEGER NOT NULL REFERENCES kids (id) ON DELETE CASCADE,
  chore_id INTEGER REFERENCES chores (id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  tokens INTEGER NOT NULL CHECK (tokens >= 0),
  created_at INTEGER NOT NULL,
  paycheck_id INTEGER REFERENCES paychecks (id) ON DELETE CASCADE
);
CREATE INDEX idx_chore_logs_unpaid ON chore_logs (kid_id, paycheck_id);

-- One row per kid per payday. kind: scheduled | manual ("Pay now").
-- The UNIQUE constraint makes a repeated payroll run fail instead of paying twice.
CREATE TABLE paychecks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kid_id INTEGER NOT NULL REFERENCES kids (id) ON DELETE CASCADE,
  period_start INTEGER NOT NULL,
  period_end INTEGER NOT NULL,
  allowance INTEGER NOT NULL,
  chores INTEGER NOT NULL,
  gross INTEGER NOT NULL,
  tax INTEGER NOT NULL,
  net INTEGER NOT NULL,
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (kid_id, period_start)
);

-- How a paycheck's tax was worked out: one row per tax bracket it reached.
--   floor / ceiling: the part of gross pay this bracket covers (ceiling NULL = no limit)
--   rate: percent
--   taxed: how much of the paycheck fell in this bracket
--   tax: tokens taken, rounded down
CREATE TABLE paycheck_taxes (
  paycheck_id INTEGER NOT NULL REFERENCES paychecks (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  floor INTEGER NOT NULL,
  ceiling INTEGER,
  rate REAL NOT NULL,
  taxed INTEGER NOT NULL,
  tax INTEGER NOT NULL,
  PRIMARY KEY (paycheck_id, position)
);

-- The Black Market's price history: one row per tick, plus manual changes.
--   trend: where the hidden trend line was at that moment
--   kind: tick | manual
CREATE TABLE market_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  price REAL NOT NULL,
  trend REAL NOT NULL,
  kind TEXT NOT NULL
);
CREATE INDEX idx_market_prices_at ON market_prices (at);

-- Downturns: a slide below the trend, a pause at the bottom, then a recovery.
-- `depth` is a fraction (0.15 = 15% below trend). `ended_at` is set if one is
-- cut short, e.g. by setting the price by hand.
CREATE TABLE market_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at INTEGER NOT NULL,
  depth REAL NOT NULL,
  fall_ms INTEGER NOT NULL,
  hold_ms INTEGER NOT NULL,
  recover_ms INTEGER NOT NULL,
  ended_at INTEGER
);

-- Everything the market needs to take its next step. Always exactly one row.
--   trend_price / trend_at: a point on the hidden trend line; it grows from
--     there at monthly_rate percent per month
--   wander / wiggle: the current slow drift and small noise (log scale)
--   events_per_month, event_depth (percent), choppiness (0-10): tuning knobs
CREATE TABLE market_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  trend_price REAL NOT NULL,
  trend_at INTEGER NOT NULL,
  monthly_rate REAL NOT NULL,
  wander REAL NOT NULL DEFAULT 0,
  wiggle REAL NOT NULL DEFAULT 0,
  events_per_month REAL NOT NULL,
  event_depth REAL NOT NULL,
  choppiness REAL NOT NULL,
  last_tick_at INTEGER NOT NULL
);

-- Payroll settings. Always exactly one row.
--   pay_frequency: weekly | biweekly
--   pay_weekday: 1 (Monday) to 7 (Sunday), Central time
--   pay_minute: minutes after midnight, Central time
--   tax_brackets: JSON list of { "floor": tokens, "rate": percent }, lowest first
--   last_period_end: when the last pay period ended; the next one starts here
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pay_frequency TEXT NOT NULL,
  pay_weekday INTEGER NOT NULL,
  pay_minute INTEGER NOT NULL,
  tax_brackets TEXT NOT NULL,
  last_period_end INTEGER NOT NULL
);

-- Starting values. The market opens at 10 tokens a share, growing 10% a month.
-- Payday is Friday at 5pm, with no tax until the brackets are set.
INSERT INTO market_state (id, trend_price, trend_at, monthly_rate, events_per_month, event_depth, choppiness, last_tick_at)
VALUES (1, 10, unixepoch() * 1000, 10, 1, 14, 4, unixepoch() * 1000);

INSERT INTO market_prices (at, price, trend, kind) VALUES (unixepoch() * 1000, 10, 10, 'manual');

INSERT INTO settings (id, pay_frequency, pay_weekday, pay_minute, tax_brackets, last_period_end)
VALUES (1, 'weekly', 5, 1020, '[{"floor":0,"rate":0}]', unixepoch() * 1000);
