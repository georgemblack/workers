import { describe, expect, it } from "vite-plus/test";
import { DAY, MONTH, TICK, eventDip, isActive, step, trendAt } from "./market";
import type { MarketEvent, MarketState } from "./market";

// A repeatable random number generator, so runs are the same every time.
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return (s - 1) / 2_147_483_646;
  };
}

const START: MarketState = {
  trend_price: 10,
  trend_at: 0,
  monthly_rate: 10,
  wander: 0,
  wiggle: 0,
  events_per_month: 1,
  event_depth: 14,
  choppiness: 4,
  last_tick_at: 0,
};

// Runs the market tick by tick, the way the scheduler and market-store do.
function simulate(state: MarketState, months: number, random: () => number) {
  const current = { ...state };
  let active: MarketEvent | null = null;
  let events = 0;
  const prices: Array<number> = [];
  for (let at = TICK; at <= months * MONTH; at += TICK) {
    if (active && !isActive(active, at)) {
      active = null;
    }
    const next = step(current, active, at, random);
    if (next.event) {
      events++;
      active = { ...next.event, id: events, ended_at: null };
    }
    Object.assign(current, { wander: next.wander, wiggle: next.wiggle, last_tick_at: at });
    prices.push(next.price);
  }
  return { prices, events };
}

describe("trendAt", () => {
  it("grows at the monthly rate", () => {
    expect(trendAt(START, MONTH)).toBeCloseTo(11);
    expect(trendAt(START, 2 * MONTH)).toBeCloseTo(12.1);
  });
});

describe("eventDip", () => {
  const event = { started_at: 0, depth: 0.2, fall_ms: 3 * DAY, hold_ms: DAY, recover_ms: 6 * DAY };

  it("slides down, holds, and recovers without jumping", () => {
    expect(eventDip(event, 0)).toBe(0);
    expect(eventDip(event, 1.5 * DAY)).toBeCloseTo(0.1);
    expect(eventDip(event, 3.5 * DAY)).toBe(0.2);
    expect(eventDip(event, 7 * DAY)).toBeCloseTo(0.1);
    expect(eventDip(event, 10 * DAY)).toBe(0);
    // No step from one tick to the next is bigger than about 1% of the price.
    for (let at = 0; at < 10 * DAY; at += TICK) {
      expect(Math.abs(eventDip(event, at + TICK) - eventDip(event, at))).toBeLessThan(0.012);
    }
  });
});

describe("step", () => {
  it("averages out to the monthly rate over time", () => {
    // Over a year, the price ends close to the trend line (10 × 1.1¹²),
    // across several different random runs.
    for (const seed of [1, 2, 3, 4, 5]) {
      const { prices } = simulate(START, 12, seeded(seed));
      const final = prices.at(-1) ?? 0;
      const target = trendAt(START, 12 * MONTH);
      expect(Math.abs(final / target - 1)).toBeLessThan(0.2);
    }
  });

  it("has downturns, but no wild swings from one tick to the next", () => {
    const { prices, events } = simulate(START, 6, seeded(42));
    expect(events).toBeGreaterThan(1);
    let biggest = 0;
    for (let i = 1; i < prices.length; i++) {
      biggest = Math.max(biggest, Math.abs(prices[i] / prices[i - 1] - 1));
    }
    expect(biggest).toBeLessThan(0.04);
  });

  it("has some down days", () => {
    const { prices } = simulate(START, 3, seeded(7));
    const daily = prices.filter((_, i) => (i + 1) % 12 === 0);
    const down = daily.filter((p, i) => i > 0 && p < daily[i - 1]).length;
    expect(down).toBeGreaterThan(daily.length * 0.15);
  });

  it("follows the trend exactly when smooth and without downturns", () => {
    const calm = { ...START, choppiness: 0, events_per_month: 0 };
    const { prices } = simulate(calm, 1, seeded(1));
    expect(prices.at(-1)).toBeCloseTo(11);
  });

  it("starts no new downturn while one is running", () => {
    const active: MarketEvent = {
      id: 1,
      started_at: 0,
      depth: 0.1,
      fall_ms: DAY,
      hold_ms: DAY,
      recover_ms: DAY,
      ended_at: null,
    };
    const always = { ...START, events_per_month: 1e9 };
    expect(step(always, active, TICK, seeded(1)).event).toBeNull();
    expect(step(always, null, TICK, seeded(1)).event).not.toBeNull();
  });
});
