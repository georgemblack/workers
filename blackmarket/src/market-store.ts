// Reading and saving the Black Market in D1. The price math is in market.ts.

import { UserError } from "./errors";
import { DAY, TICK, eventDip, eventEnd, isActive, step, trendAt } from "./market";
import type { MarketEvent, MarketState } from "./market";

export interface PricePoint {
  at: number;
  price: number;
  trend: number;
}

export async function loadState(db: D1Database): Promise<MarketState> {
  const state = await db.prepare("SELECT * FROM market_state WHERE id = 1").first<MarketState>();
  if (!state) {
    throw new Error("market_state is missing; run the migrations");
  }
  return state;
}

// The downturn in progress at `at`, if any.
export async function activeEvent(db: D1Database, at: number): Promise<MarketEvent | null> {
  const event = await db
    .prepare("SELECT * FROM market_events WHERE ended_at IS NULL ORDER BY started_at DESC LIMIT 1")
    .first<MarketEvent>();
  return event && isActive(event, at) ? event : null;
}

export async function latestPrice(db: D1Database): Promise<PricePoint> {
  const row = await db
    .prepare("SELECT at, price, trend FROM market_prices ORDER BY at DESC, id DESC LIMIT 1")
    .first<PricePoint>();
  if (!row) {
    throw new Error("market_prices is empty; run the migrations");
  }
  return row;
}

// The price at or just before `at`, for "change today" and "change this week".
async function priceAsOf(db: D1Database, at: number): Promise<number | null> {
  const row = await db
    .prepare("SELECT price FROM market_prices WHERE at <= ? ORDER BY at DESC, id DESC LIMIT 1")
    .bind(at)
    .first<{ price: number }>();
  return row?.price ?? null;
}

// Moves the market forward one step and saves the new price. The WHERE on
// last_tick_at means two overlapping runs can't both tick.
export async function tick(db: D1Database, now: number, random: () => number = Math.random) {
  const state = await loadState(db);
  if (now <= state.last_tick_at) {
    return null;
  }
  const active = await activeEvent(db, now);
  const next = step(state, active, now, random);
  const statements = [
    db
      .prepare(
        `INSERT INTO market_prices (at, price, trend, kind)
         SELECT ?, ?, ?, 'tick' WHERE (SELECT last_tick_at FROM market_state WHERE id = 1) = ?`,
      )
      .bind(now, next.price, next.trend, state.last_tick_at),
  ];
  if (next.event) {
    const e = next.event;
    statements.push(
      db
        .prepare(
          `INSERT INTO market_events (started_at, depth, fall_ms, hold_ms, recover_ms)
           SELECT ?, ?, ?, ?, ? WHERE (SELECT last_tick_at FROM market_state WHERE id = 1) = ?`,
        )
        .bind(e.started_at, e.depth, e.fall_ms, e.hold_ms, e.recover_ms, state.last_tick_at),
    );
  }
  statements.push(
    db
      .prepare(
        "UPDATE market_state SET wander = ?, wiggle = ?, last_tick_at = ? WHERE id = 1 AND last_tick_at = ?",
      )
      .bind(next.wander, next.wiggle, now, state.last_tick_at),
  );
  await db.batch(statements);
  return next;
}

// Whether it's time for the next tick. The 5 minutes of slack stops a cron run
// that fires a little early from skipping a whole 15-minute round.
export function tickDue(state: MarketState, now: number): boolean {
  return now - state.last_tick_at >= TICK - 5 * 60 * 1000;
}

// Sets the price by hand. The hidden trend line restarts from the new price,
// any downturn in progress ends, and the market carries on from there.
export async function setPrice(db: D1Database, price: number, now: number) {
  if (!(price > 0) || !Number.isFinite(price)) {
    throw new UserError("The price must be above zero.");
  }
  await db.batch([
    db
      .prepare(
        "UPDATE market_state SET trend_price = ?, trend_at = ?, wander = 0, wiggle = 0 WHERE id = 1",
      )
      .bind(price, now),
    db
      .prepare(
        "UPDATE market_events SET ended_at = ? WHERE ended_at IS NULL AND started_at + fall_ms + hold_ms + recover_ms > ?",
      )
      .bind(now, now),
    db
      .prepare("INSERT INTO market_prices (at, price, trend, kind) VALUES (?, ?, ?, 'manual')")
      .bind(now, price, price),
  ]);
}

export interface MarketSettings {
  monthly_rate: number;
  events_per_month: number;
  event_depth: number;
  choppiness: number;
}

// Changes the market's tuning. A new monthly rate only applies from now on:
// the trend line bends here rather than jumping.
export async function updateSettings(db: D1Database, settings: MarketSettings, now: number) {
  const state = await loadState(db);
  const anchor = trendAt(state, now);
  await db
    .prepare(
      `UPDATE market_state SET trend_price = ?, trend_at = ?, monthly_rate = ?,
         events_per_month = ?, event_depth = ?, choppiness = ? WHERE id = 1`,
    )
    .bind(
      anchor,
      now,
      settings.monthly_rate,
      settings.events_per_month,
      settings.event_depth,
      settings.choppiness,
    )
    .run();
}

// A downturn as shown in the admin UI.
export interface EventSummary {
  id: number;
  started_at: number;
  ends_at: number;
  ended_at: number | null;
  depth: number;
  // How far below the trend it's pushing the price right now (0 if over).
  current_dip: number;
  active: boolean;
}

function summarize(event: MarketEvent, now: number): EventSummary {
  const active = isActive(event, now);
  return {
    id: event.id,
    started_at: event.started_at,
    ends_at: eventEnd(event),
    ended_at: event.ended_at,
    depth: event.depth,
    current_dip: active ? eventDip(event, now) : 0,
    active,
  };
}

// Everything the dashboard and market page show about the market.
export async function marketSummary(db: D1Database, now: number) {
  const [state, latest, dayAgo, weekAgo, events] = await Promise.all([
    loadState(db),
    latestPrice(db),
    priceAsOf(db, now - DAY),
    priceAsOf(db, now - 7 * DAY),
    db.prepare("SELECT * FROM market_events ORDER BY started_at DESC LIMIT 10").all<MarketEvent>(),
  ]);
  const summaries = events.results.map((e) => summarize(e, now));
  return {
    price: latest.price,
    priced_at: latest.at,
    trend: trendAt(state, now),
    day_ago: dayAgo,
    week_ago: weekAgo,
    next_tick_at: state.last_tick_at + TICK,
    settings: {
      monthly_rate: state.monthly_rate,
      events_per_month: state.events_per_month,
      event_depth: state.event_depth,
      choppiness: state.choppiness,
    },
    active_event: summaries.find((e) => e.active) ?? null,
    recent_events: summaries,
  };
}

const RANGES = { "1d": DAY, "1w": 7 * DAY, "1m": 30 * DAY, all: null };
export type HistoryRange = keyof typeof RANGES;

export function isRange(value: string): value is HistoryRange {
  return Object.hasOwn(RANGES, value);
}

// Price history for the chart. The full history is thinned to at most about
// 1,000 points so phones don't have to draw thousands.
export async function history(db: D1Database, range: HistoryRange, now: number) {
  const span = RANGES[range];
  const since = span === null ? 0 : now - span;
  const rows = await db
    .prepare("SELECT at, price, trend FROM market_prices WHERE at >= ? ORDER BY at, id")
    .bind(since)
    .all<PricePoint>();
  const points = rows.results;
  const every = Math.ceil(points.length / 1000);
  return every <= 1 ? points : points.filter((_, i) => i % every === 0 || i === points.length - 1);
}
