// End-to-end checks of payroll, banking, trading and the market against a
// real SQLite database with the migrations applied.

import { describe, expect, it } from "vite-plus/test";
import { bank, getKid, trade } from "./ledger";
import { DAY, MONTH, TICK } from "./market";
import { latestPrice, loadState, setPrice, tick, updateSettings } from "./market-store";
import { loadSettings, nextPayday, payEarly, runPayroll, saveSettings } from "./payroll";
import { runScheduled } from "./scheduler";
import { MICRO } from "./shared/trade";
import { testDb } from "./test-db";

// Friday 4 December 2026, 5pm Central (11pm UTC).
const FRIDAY_5PM = Date.UTC(2026, 11, 4, 23, 0);

async function addKid(db: D1Database, name: string, allowance: number) {
  const row = await db
    .prepare("INSERT INTO kids (name, allowance, created_at) VALUES (?, ?, 0) RETURNING id")
    .bind(name, allowance)
    .first<{ id: number }>();
  return row?.id ?? 0;
}

async function logChore(db: D1Database, kidId: number, tokens: number, at: number) {
  await db
    .prepare(
      "INSERT INTO chore_logs (kid_id, description, tokens, created_at) VALUES (?, 'Dishes', ?, ?)",
    )
    .bind(kidId, tokens, at)
    .run();
}

async function setup(start = FRIDAY_5PM - 7 * DAY) {
  const db = testDb();
  // The migration stamps the market's opening with the real current time.
  // Move it to time 0 so every time used in these tests comes after it.
  await db.batch([
    db.prepare("UPDATE market_prices SET at = 0"),
    db.prepare("UPDATE market_state SET trend_at = 0, last_tick_at = 0"),
  ]);
  await db.prepare("UPDATE settings SET last_period_end = ?").bind(start).run();
  await saveSettings(db, {
    pay_frequency: "weekly",
    pay_weekday: 5,
    pay_minute: 17 * 60,
    tax_brackets: [
      { floor: 0, rate: 0 },
      { floor: 20, rate: 10 },
      { floor: 50, rate: 25 },
    ],
  });
  return db;
}

describe("nextPayday", () => {
  const base = { pay_frequency: "weekly" as const, pay_weekday: 5, pay_minute: 17 * 60 };

  it("is the next Friday at 5pm Central", () => {
    // From Monday 30 November → Friday 4 December, 5pm CST (11pm UTC).
    const monday = Date.UTC(2026, 10, 30, 15, 0);
    expect(nextPayday({ ...base, last_period_end: monday })).toBe(FRIDAY_5PM);
  });

  it("is a week later when the last period ended exactly on payday", () => {
    expect(nextPayday({ ...base, last_period_end: FRIDAY_5PM })).toBe(FRIDAY_5PM + 7 * DAY);
  });

  it("skips a week when paying every two weeks", () => {
    expect(nextPayday({ ...base, pay_frequency: "biweekly", last_period_end: FRIDAY_5PM })).toBe(
      FRIDAY_5PM + 14 * DAY,
    );
  });

  it("stays at 5pm local time across daylight saving changes", () => {
    // Friday 3 July 2026 is in daylight time: 5pm CDT is 10pm UTC.
    const julyFirst = Date.UTC(2026, 6, 1, 12, 0);
    expect(nextPayday({ ...base, last_period_end: julyFirst })).toBe(Date.UTC(2026, 6, 3, 22, 0));
  });
});

describe("runPayroll", () => {
  it("pays allowance plus chores, minus progressive tax", async () => {
    const db = await setup();
    const sam = await addKid(db, "Sam", 50);
    const alex = await addKid(db, "Alex", 10);
    await logChore(db, sam, 10, FRIDAY_5PM - DAY);

    const result = await runPayroll(db, FRIDAY_5PM, "scheduled");

    // Sam: 60 gross, tax 0 + 3 + 2 = 5. Alex: 10 gross, no tax.
    expect(result.paychecks).toEqual([
      { kid_id: sam, name: "Sam", gross: 60, tax: 5, net: 55 },
      { kid_id: alex, name: "Alex", gross: 10, tax: 0, net: 10 },
    ]);
    expect((await getKid(db, sam)).cash).toBe(55);

    const taxes = await db
      .prepare("SELECT taxed, tax FROM paycheck_taxes ORDER BY paycheck_id, position")
      .all();
    expect(taxes.results).toHaveLength(4);

    const unpaid = await db
      .prepare("SELECT COUNT(*) AS n FROM chore_logs WHERE paycheck_id IS NULL")
      .first<{ n: number }>();
    expect(unpaid?.n).toBe(0);
    expect((await loadSettings(db)).last_period_end).toBe(FRIDAY_5PM);
  });

  it("can't pay the same period twice", async () => {
    const db = await setup();
    await addKid(db, "Sam", 50);
    await runPayroll(db, FRIDAY_5PM, "scheduled");
    await expect(runPayroll(db, FRIDAY_5PM, "scheduled")).rejects.toThrow(/hasn't ended/);
    expect(
      (await db.prepare("SELECT COUNT(*) AS n FROM paychecks").first<{ n: number }>())?.n,
    ).toBe(1);
  });

  it("leaves chores logged after the period for the next paycheck", async () => {
    const db = await setup();
    const sam = await addKid(db, "Sam", 0);
    await logChore(db, sam, 10, FRIDAY_5PM + 60_000);
    const result = await runPayroll(db, FRIDAY_5PM, "scheduled");
    expect(result.paychecks).toEqual([]);
  });

  it("pays the current period early, and not again on payday", async () => {
    const db = await setup();
    const sam = await addKid(db, "Sam", 30);
    const wednesday = FRIDAY_5PM - 2 * DAY;
    const result = await payEarly(db, wednesday);
    expect(result.period_end).toBe(FRIDAY_5PM);
    // A chore logged after paying early waits for the next paycheck.
    await logChore(db, sam, 10, wednesday + 60_000);
    await runScheduled(db, FRIDAY_5PM);
    expect((await getKid(db, sam)).cash).toBe(29);
    expect(nextPayday(await loadSettings(db))).toBe(FRIDAY_5PM + 7 * DAY);
    await runScheduled(db, FRIDAY_5PM + 7 * DAY);
    // 40 gross: 10% of 20 = 2 tax.
    expect((await getKid(db, sam)).cash).toBe(29 + 38);
  });

  it("runs on schedule from the cron job, once", async () => {
    const db = await setup();
    const sam = await addKid(db, "Sam", 30);
    await runScheduled(db, FRIDAY_5PM - 15 * 60_000);
    expect((await getKid(db, sam)).cash).toBe(0);
    await runScheduled(db, FRIDAY_5PM);
    await runScheduled(db, FRIDAY_5PM + 15 * 60_000);
    // 30 gross: 10% of 10 = 1 tax.
    expect((await getKid(db, sam)).cash).toBe(29);
  });
});

describe("bank", () => {
  it("deposits, withdraws and adjusts, never going below zero", async () => {
    const db = await setup();
    const sam = await addKid(db, "Sam", 0);
    await bank(db, sam, { type: "deposit", tokens: 20, note: null }, 1);
    await bank(db, sam, { type: "withdrawal", tokens: 5, note: "Candy" }, 2);
    await bank(db, sam, { type: "adjustment", tokens: -3, note: "Correction" }, 3);
    expect((await getKid(db, sam)).cash).toBe(12);

    await expect(bank(db, sam, { type: "withdrawal", tokens: 13, note: null }, 4)).rejects.toThrow(
      /only has 12/,
    );
    await expect(bank(db, sam, { type: "adjustment", tokens: 5, note: null }, 5)).rejects.toThrow(
      /note/,
    );
    const ledger = await db
      .prepare("SELECT tokens FROM ledger ORDER BY id")
      .all<{ tokens: number }>();
    expect(ledger.results.map((r) => r.tokens)).toEqual([20, -5, -3]);
  });
});

describe("trade", () => {
  it("buys and sells at the latest price", async () => {
    const db = await setup();
    const sam = await addKid(db, "Sam", 0);
    await bank(db, sam, { type: "deposit", tokens: 100, note: null }, 1);
    await setPrice(db, 12.5, 2);

    await trade(db, sam, { side: "buy", unit: "tokens", amount: 50, price: 12.5 }, 3);
    let kid = await getKid(db, sam);
    expect([kid.cash, kid.micro_shares]).toEqual([50, 4 * MICRO]);

    await setPrice(db, 15, 4);
    await expect(
      trade(db, sam, { side: "sell", unit: "all", amount: 0, price: 12.5 }, 5),
    ).rejects.toThrow(/price just changed/);
    await trade(db, sam, { side: "sell", unit: "all", amount: 0, price: 15 }, 5);
    kid = await getKid(db, sam);
    expect([kid.cash, kid.micro_shares]).toEqual([110, 0]);
  });

  it("refuses trades the kid can't afford", async () => {
    const db = await setup();
    const sam = await addKid(db, "Sam", 0);
    await expect(
      trade(db, sam, { side: "buy", unit: "tokens", amount: 5, price: 10 }, 1),
    ).rejects.toThrow(/only 0/);
  });
});

describe("market store", () => {
  it("ticks forward and records prices", async () => {
    const db = await setup();
    const start = (await loadState(db)).last_tick_at;
    await tick(db, start + TICK, () => 0.5);
    const latest = await latestPrice(db);
    expect(latest.at).toBe(start + TICK);
    expect(latest.price).toBeGreaterThan(9);
    // A second tick at the same moment does nothing.
    await tick(db, start + TICK, () => 0.5);
    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM market_prices")
      .first<{ n: number }>();
    expect(count?.n).toBe(2);
  });

  it("restarts the trend from a price set by hand", async () => {
    const db = await setup();
    await setPrice(db, 20, 1000);
    const state = await loadState(db);
    expect([state.trend_price, state.trend_at, state.wander]).toEqual([20, 1000, 0]);
  });

  it("bends the trend line instead of jumping when the rate changes", async () => {
    const db = await setup();
    const before = await loadState(db);
    const at = before.trend_at + MONTH;
    await updateSettings(
      db,
      { monthly_rate: 0, events_per_month: 0, event_depth: 10, choppiness: 0 },
      at,
    );
    const after = await loadState(db);
    expect(after.trend_price).toBeCloseTo(11);
    expect(after.monthly_rate).toBe(0);
  });

  it("deletes everything belonging to a deleted kid", async () => {
    const db = await setup();
    const sam = await addKid(db, "Sam", 30);
    await logChore(db, sam, 5, FRIDAY_5PM - DAY);
    await runPayroll(db, FRIDAY_5PM, "scheduled");
    await db.prepare("DELETE FROM kids WHERE id = ?").bind(sam).run();
    for (const table of ["ledger", "paychecks", "paycheck_taxes", "chore_logs"]) {
      const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
      expect(row?.n).toBe(0);
    }
  });
});
