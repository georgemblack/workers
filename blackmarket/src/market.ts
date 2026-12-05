// The Black Market: one household fund whose share price moves on its own.
//
// The price is built from three layers on top of a hidden trend line:
//  1. The trend line grows smoothly at the monthly rate. The price always
//     comes back to it, which is what makes the long-run return come out right.
//  2. Downturns ("events") now and then: the price slides below the trend for a
//     few days, sits at the bottom, then recovers over about a week.
//  3. A slow random wander (good or bad stretches lasting days) plus a small
//     wiggle from tick to tick. Both fade back to zero over time.
//
// price = trend × (1 − downturn) × e^(wander + wiggle)

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
export const MONTH = 30 * DAY;
export const TICK = 2 * HOUR;

export interface MarketState {
  trend_price: number;
  trend_at: number;
  monthly_rate: number;
  wander: number;
  wiggle: number;
  events_per_month: number;
  event_depth: number;
  choppiness: number;
  last_tick_at: number;
}

export interface MarketEvent {
  id: number;
  started_at: number;
  depth: number;
  fall_ms: number;
  hold_ms: number;
  recover_ms: number;
  ended_at: number | null;
}

export type NewMarketEvent = Omit<MarketEvent, "id" | "ended_at">;

// How long the slow wander and the small wiggle take to fade (their "memory").
const WANDER_MEMORY = 2.5 * DAY;
const WIGGLE_MEMORY = 6 * HOUR;
// How big each tick's random nudge is at choppiness 1. At the default
// choppiness of 4, the wander usually stays within a few percent of the trend
// and the price rarely moves more than about 1% in one tick.
const WANDER_STEP = 0.000875;
const WIGGLE_STEP = 0.000625;

// Where the hidden trend line is at time `at`.
export function trendAt(
  state: Pick<MarketState, "trend_price" | "trend_at" | "monthly_rate">,
  at: number,
) {
  return state.trend_price * (1 + state.monthly_rate / 100) ** ((at - state.trend_at) / MONTH);
}

export function eventEnd(event: Omit<MarketEvent, "id" | "ended_at">): number {
  return event.started_at + event.fall_ms + event.hold_ms + event.recover_ms;
}

export function isActive(event: MarketEvent, at: number): boolean {
  return event.ended_at === null && event.started_at <= at && at < eventEnd(event);
}

// How far below the trend a downturn pushes the price at time `at`, as a
// fraction. Eases down, holds, then eases back up, so it never jumps.
export function eventDip(event: Omit<MarketEvent, "id" | "ended_at">, at: number): number {
  const x = at - event.started_at;
  if (x < 0) {
    return 0;
  }
  if (x < event.fall_ms) {
    return (event.depth * (1 - Math.cos((Math.PI * x) / event.fall_ms))) / 2;
  }
  if (x < event.fall_ms + event.hold_ms) {
    return event.depth;
  }
  const y = x - event.fall_ms - event.hold_ms;
  if (y < event.recover_ms) {
    return (event.depth * (1 + Math.cos((Math.PI * y) / event.recover_ms))) / 2;
  }
  return 0;
}

// A normally distributed random number (mean 0, standard deviation 1).
function normal(random: () => number): number {
  let u = 0;
  while (u === 0) {
    u = random();
  }
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

// A new downturn with a random size and shape around the typical depth.
export function newEvent(state: MarketState, at: number, random: () => number): NewMarketEvent {
  return {
    started_at: at,
    depth: Math.min(0.9, (state.event_depth / 100) * (0.6 + 0.8 * random())),
    fall_ms: Math.round((2 + 3 * random()) * DAY),
    hold_ms: Math.round((0.5 + 1.5 * random()) * DAY),
    recover_ms: Math.round((5 + 4 * random()) * DAY),
  };
}

export interface Step {
  price: number;
  trend: number;
  wander: number;
  wiggle: number;
  // A downturn that starts on this step, if any.
  event: NewMarketEvent | null;
}

// Moves the market forward from its last tick to `at`. Pure: the caller saves
// the result. `active` is the downturn in progress, if there is one.
export function step(
  state: MarketState,
  active: MarketEvent | null,
  at: number,
  random: () => number = Math.random,
): Step {
  // Normally 2 hours. Capped so that if the worker misses a long stretch, the
  // market takes one ordinary-sized step rather than a huge one.
  const dt = Math.min(Math.max(at - state.last_tick_at, 0), 4 * TICK);
  const scale = Math.sqrt(dt / TICK);

  const wander =
    Math.exp(-dt / WANDER_MEMORY) * state.wander +
    WANDER_STEP * state.choppiness * scale * normal(random);
  const wiggle =
    Math.exp(-dt / WIGGLE_MEMORY) * state.wiggle +
    WIGGLE_STEP * state.choppiness * scale * normal(random);

  // Only one downturn runs at a time.
  let event: NewMarketEvent | null = null;
  if (!active && random() < (state.events_per_month * dt) / MONTH) {
    event = newEvent(state, at, random);
  }
  const current = active ?? event;
  const dip = current ? eventDip(current, at) : 0;

  const trend = trendAt(state, at);
  return { price: trend * (1 - dip) * Math.exp(wander + wiggle), trend, wander, wiggle, event };
}
