// The admin API. Everything here is behind Cloudflare Access (see access.ts).

import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { UserError } from "../errors";
import { bank, getKid, trade } from "../ledger";
import type { Kid } from "../ledger";
import {
  history,
  isRange,
  latestPrice,
  marketSummary,
  setPrice,
  updateSettings,
} from "../market-store";
import { loadSettings, nextPayday, runPayroll, saveSettings } from "../payroll";
import type {
  Chore,
  ChoreLog,
  Dashboard,
  KidDetail,
  KidSummary,
  LedgerEntry,
  Paycheck,
  PaycheckDetail,
  PaycheckTax,
  PendingPay,
  SettingsResponse,
} from "../shared/api";
import { bracketError } from "../shared/tax";
import { sharesValue } from "../shared/trade";

type Env = { Bindings: Cloudflare.Env };

export const api = new Hono<Env>();

// Reads and checks a JSON request body, turning problems into a readable 400.
async function body<T>(c: Context<Env>, schema: z.ZodType<T>): Promise<T> {
  const raw: unknown = await c.req.json().catch(() => null);
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue.path.join(".");
    throw new UserError(field ? `${field}: ${issue.message}` : issue.message);
  }
  return result.data;
}

function id(c: Context<Env>, name = "id"): number {
  const value = Number(c.req.param(name));
  if (!Number.isInteger(value) || value < 1) {
    throw new UserError("Not found.", 404);
  }
  return value;
}

const tokens = z.number().int().min(0).max(1_000_000);
const name = z.string().trim().min(1).max(80);

function summarizeKid(kid: Kid, price: number): KidSummary {
  const invested = sharesValue(kid.micro_shares, price);
  return {
    id: kid.id,
    name: kid.name,
    allowance: kid.allowance,
    cash: kid.cash,
    micro_shares: kid.micro_shares,
    invested,
    net_worth: kid.cash + invested,
  };
}

async function allKids(db: D1Database, price: number): Promise<Array<KidSummary>> {
  const rows = await db.prepare("SELECT * FROM kids ORDER BY name, id").all<Kid>();
  return rows.results.map((kid) => summarizeKid(kid, price));
}

const LEDGER_SELECT = `SELECT ledger.*, kids.name AS kid_name FROM ledger JOIN kids ON kids.id = ledger.kid_id`;
const CHORE_LOG_SELECT = `SELECT chore_logs.*, kids.name AS kid_name FROM chore_logs JOIN kids ON kids.id = chore_logs.kid_id`;
const PAYCHECK_SELECT = `SELECT paychecks.*, kids.name AS kid_name FROM paychecks JOIN kids ON kids.id = paychecks.kid_id`;

// ---- Dashboard ----

api.get("/dashboard", async (c) => {
  const db = c.env.DB;
  const now = Date.now();
  const [market, settings, pending] = await Promise.all([
    marketSummary(db, now),
    loadSettings(db),
    db
      .prepare(
        "SELECT kid_id, COUNT(*) AS count, SUM(tokens) AS tokens FROM chore_logs WHERE paycheck_id IS NULL GROUP BY kid_id",
      )
      .all<PendingPay>(),
  ]);
  const dashboard: Dashboard = {
    kids: await allKids(db, market.price),
    market,
    payroll: {
      next_payday: nextPayday(settings),
      period_start: settings.last_period_end,
      pending: pending.results,
    },
  };
  return c.json(dashboard);
});

// ---- Market ----

api.get("/market", async (c) => c.json(await marketSummary(c.env.DB, Date.now())));

api.get("/market/history", async (c) => {
  const range = c.req.query("range") ?? "1w";
  if (!isRange(range)) {
    throw new UserError("Unknown range.");
  }
  return c.json({ points: await history(c.env.DB, range, Date.now()) });
});

api.patch("/market/settings", async (c) => {
  const settings = await body(
    c,
    z.object({
      monthly_rate: z.number().min(-50).max(100),
      events_per_month: z.number().min(0).max(10),
      event_depth: z.number().min(0).max(80),
      choppiness: z.number().min(0).max(10),
    }),
  );
  await updateSettings(c.env.DB, settings, Date.now());
  return c.json({ ok: true });
});

api.post("/market/price", async (c) => {
  const { price } = await body(c, z.object({ price: z.number().positive().max(1_000_000) }));
  await setPrice(c.env.DB, price, Date.now());
  return c.json({ ok: true });
});

// ---- Kids ----

api.get("/kids", async (c) => {
  const latest = await latestPrice(c.env.DB);
  return c.json({ kids: await allKids(c.env.DB, latest.price), price: latest.price });
});

const kidFields = z.object({ name, allowance: tokens });

api.post("/kids", async (c) => {
  const kid = await body(c, kidFields);
  const row = await c.env.DB.prepare(
    "INSERT INTO kids (name, allowance, created_at) VALUES (?, ?, ?) RETURNING id",
  )
    .bind(kid.name, kid.allowance, Date.now())
    .first<{ id: number }>();
  return c.json({ id: row?.id }, 201);
});

api.get("/kids/:id", async (c) => {
  const db = c.env.DB;
  const kidId = id(c);
  const [kid, latest, ledger, paychecks, unpaid] = await Promise.all([
    getKid(db, kidId),
    latestPrice(db),
    db
      .prepare(`${LEDGER_SELECT} WHERE ledger.kid_id = ? ORDER BY ledger.id DESC LIMIT 100`)
      .bind(kidId)
      .all<LedgerEntry>(),
    db
      .prepare(`${PAYCHECK_SELECT} WHERE paychecks.kid_id = ? ORDER BY period_end DESC LIMIT 52`)
      .bind(kidId)
      .all<Paycheck>(),
    db
      .prepare(
        `${CHORE_LOG_SELECT} WHERE chore_logs.kid_id = ? AND paycheck_id IS NULL ORDER BY created_at DESC`,
      )
      .bind(kidId)
      .all<ChoreLog>(),
  ]);
  const detail: KidDetail = {
    kid: summarizeKid(kid, latest.price),
    price: latest.price,
    ledger: ledger.results,
    paychecks: paychecks.results,
    unpaid: unpaid.results,
  };
  return c.json(detail);
});

api.patch("/kids/:id", async (c) => {
  const kidId = id(c);
  await getKid(c.env.DB, kidId);
  const kid = await body(c, kidFields);
  await c.env.DB.prepare("UPDATE kids SET name = ?, allowance = ? WHERE id = ?")
    .bind(kid.name, kid.allowance, kidId)
    .run();
  return c.json({ ok: true });
});

// Deletes a kid and everything that belongs to them.
api.delete("/kids/:id", async (c) => {
  const kidId = id(c);
  await getKid(c.env.DB, kidId);
  await c.env.DB.prepare("DELETE FROM kids WHERE id = ?").bind(kidId).run();
  return c.json({ ok: true });
});

api.post("/kids/:id/bank", async (c) => {
  const entry = await body(
    c,
    z.object({
      type: z.enum(["deposit", "withdrawal", "adjustment"]),
      tokens: z.number().int().min(-1_000_000).max(1_000_000),
      note: z.string().trim().max(200).nullable().default(null),
    }),
  );
  await bank(c.env.DB, id(c), entry, Date.now());
  return c.json({ ok: true });
});

api.post("/kids/:id/trade", async (c) => {
  const order = await body(
    c,
    z.object({
      side: z.enum(["buy", "sell"]),
      unit: z.enum(["tokens", "shares", "all"]),
      amount: z.number().min(0).max(1_000_000).default(0),
    }),
  );
  return c.json(await trade(c.env.DB, id(c), order, Date.now()));
});

// ---- Ledger ----

api.get("/ledger", async (c) => {
  const rows = await c.env.DB.prepare(
    `${LEDGER_SELECT} ORDER BY ledger.id DESC LIMIT 50`,
  ).all<LedgerEntry>();
  return c.json({ entries: rows.results });
});

// ---- Chores ----

api.get("/chores", async (c) => {
  const [chores, unpaid] = await Promise.all([
    c.env.DB.prepare("SELECT id, name, pay FROM chores ORDER BY name, id").all<Chore>(),
    c.env.DB.prepare(
      `${CHORE_LOG_SELECT} WHERE paycheck_id IS NULL ORDER BY created_at DESC`,
    ).all<ChoreLog>(),
  ]);
  return c.json({ chores: chores.results, unpaid: unpaid.results });
});

const choreFields = z.object({ name, pay: tokens });

api.post("/chores", async (c) => {
  const chore = await body(c, choreFields);
  await c.env.DB.prepare("INSERT INTO chores (name, pay, created_at) VALUES (?, ?, ?)")
    .bind(chore.name, chore.pay, Date.now())
    .run();
  return c.json({ ok: true }, 201);
});

api.patch("/chores/:id", async (c) => {
  const chore = await body(c, choreFields);
  const result = await c.env.DB.prepare("UPDATE chores SET name = ?, pay = ? WHERE id = ?")
    .bind(chore.name, chore.pay, id(c))
    .run();
  if (result.meta.changes === 0) {
    throw new UserError("That chore doesn't exist.", 404);
  }
  return c.json({ ok: true });
});

// Removes a chore from the catalog. Chores already logged keep their
// description and pay.
api.delete("/chores/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM chores WHERE id = ?").bind(id(c)).run();
  return c.json({ ok: true });
});

// Logs a chore for a kid, to be paid on their next paycheck: either one from
// the catalog at its price, or a one-off with its own description and pay.
api.post("/chore-logs", async (c) => {
  const db = c.env.DB;
  const log = await body(
    c,
    z.union([
      z.object({ kid_id: z.number().int(), chore_id: z.number().int() }),
      z.object({ kid_id: z.number().int(), description: name, tokens }),
    ]),
  );
  const kid = await getKid(db, log.kid_id);
  let description: string;
  let pay: number;
  let choreId: number | null = null;
  if ("chore_id" in log) {
    const chore = await db
      .prepare("SELECT id, name, pay FROM chores WHERE id = ?")
      .bind(log.chore_id)
      .first<Chore>();
    if (!chore) {
      throw new UserError("That chore doesn't exist.", 404);
    }
    ({ name: description, pay } = chore);
    choreId = chore.id;
  } else {
    ({ description, tokens: pay } = log);
  }
  const row = await db
    .prepare(
      "INSERT INTO chore_logs (kid_id, chore_id, description, tokens, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(kid.id, choreId, description, pay, Date.now())
    .first<{ id: number }>();
  return c.json({ id: row?.id, kid_name: kid.name, description, tokens: pay }, 201);
});

// Only chores that haven't been paid yet can be changed or removed.
api.patch("/chore-logs/:id", async (c) => {
  const log = await body(c, z.object({ description: name, tokens }));
  const result = await c.env.DB.prepare(
    "UPDATE chore_logs SET description = ?, tokens = ? WHERE id = ? AND paycheck_id IS NULL",
  )
    .bind(log.description, log.tokens, id(c))
    .run();
  if (result.meta.changes === 0) {
    throw new UserError("That chore was already paid, or doesn't exist.", 409);
  }
  return c.json({ ok: true });
});

api.delete("/chore-logs/:id", async (c) => {
  const result = await c.env.DB.prepare(
    "DELETE FROM chore_logs WHERE id = ? AND paycheck_id IS NULL",
  )
    .bind(id(c))
    .run();
  if (result.meta.changes === 0) {
    throw new UserError("That chore was already paid, or doesn't exist.", 409);
  }
  return c.json({ ok: true });
});

// ---- Paychecks and payroll ----

api.get("/paychecks", async (c) => {
  const rows = await c.env.DB.prepare(
    `${PAYCHECK_SELECT} ORDER BY period_end DESC, kid_name LIMIT 200`,
  ).all<Paycheck>();
  return c.json({ paychecks: rows.results });
});

api.get("/paychecks/:id", async (c) => {
  const db = c.env.DB;
  const paycheckId = id(c);
  const [paycheck, taxes, chores] = await Promise.all([
    db.prepare(`${PAYCHECK_SELECT} WHERE paychecks.id = ?`).bind(paycheckId).first<Paycheck>(),
    db
      .prepare(
        "SELECT position, floor, ceiling, rate, taxed, tax FROM paycheck_taxes WHERE paycheck_id = ? ORDER BY position",
      )
      .bind(paycheckId)
      .all<PaycheckTax>(),
    db
      .prepare(`${CHORE_LOG_SELECT} WHERE paycheck_id = ? ORDER BY created_at`)
      .bind(paycheckId)
      .all<ChoreLog>(),
  ]);
  if (!paycheck) {
    throw new UserError("That paycheck doesn't exist.", 404);
  }
  const detail: PaycheckDetail = { paycheck, taxes: taxes.results, chores: chores.results };
  return c.json(detail);
});

// "Pay now": ends the current pay period early and pays everyone.
api.post("/payroll/run", async (c) => {
  const now = Date.now();
  return c.json(await runPayroll(c.env.DB, now, "manual", now));
});

// ---- Payroll settings ----

async function settingsResponse(db: D1Database): Promise<SettingsResponse> {
  const settings = await loadSettings(db);
  return { ...settings, next_payday: nextPayday(settings) };
}

api.get("/settings", async (c) => c.json(await settingsResponse(c.env.DB)));

api.patch("/settings", async (c) => {
  const settings = await body(
    c,
    z.object({
      pay_frequency: z.enum(["weekly", "biweekly"]),
      pay_weekday: z.number().int().min(1).max(7),
      pay_minute: z
        .number()
        .int()
        .min(0)
        .max(24 * 60 - 1),
      tax_brackets: z.array(z.object({ floor: tokens, rate: z.number().min(0).max(100) })).max(20),
    }),
  );
  const problem = bracketError(settings.tax_brackets);
  if (problem) {
    throw new UserError(problem);
  }
  await saveSettings(c.env.DB, settings);
  return c.json(await settingsResponse(c.env.DB));
});
