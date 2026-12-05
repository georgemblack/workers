// Paydays: working out when the next one is, and paying everyone.

import { UserError, isUniqueFailure } from "./errors";
import { computeTax } from "./shared/tax";
import type { TaxBracket } from "./shared/tax";

// Everything is scheduled in Central time, and stored in UTC.
export const TIME_ZONE = "America/Chicago";

export type PayFrequency = "weekly" | "biweekly";

export interface Settings {
  pay_frequency: PayFrequency;
  // 1 (Monday) to 7 (Sunday).
  pay_weekday: number;
  // Minutes after midnight.
  pay_minute: number;
  tax_brackets: Array<TaxBracket>;
  last_period_end: number;
}

export async function loadSettings(db: D1Database): Promise<Settings> {
  const row = await db
    .prepare("SELECT * FROM settings WHERE id = 1")
    .first<Omit<Settings, "tax_brackets"> & { tax_brackets: string }>();
  if (!row) {
    throw new Error("settings is missing; run the migrations");
  }
  // Written only by saveSettings, which stores a checked bracket list.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return { ...row, tax_brackets: JSON.parse(row.tax_brackets) as Array<TaxBracket> };
}

export async function saveSettings(
  db: D1Database,
  settings: Omit<Settings, "last_period_end">,
): Promise<void> {
  await db
    .prepare(
      "UPDATE settings SET pay_frequency = ?, pay_weekday = ?, pay_minute = ?, tax_brackets = ? WHERE id = 1",
    )
    .bind(
      settings.pay_frequency,
      settings.pay_weekday,
      settings.pay_minute,
      JSON.stringify(settings.tax_brackets),
    )
    .run();
}

// When the next scheduled payday is: the first pay day and time after the
// last pay period ended. Every two weeks means at least a week after it.
export function nextPayday(settings: Omit<Settings, "tax_brackets">): number {
  const DAY = 24 * 60 * 60 * 1000;
  const after =
    settings.pay_frequency === "biweekly"
      ? settings.last_period_end + 7 * DAY
      : settings.last_period_end;
  const start = Temporal.Instant.fromEpochMilliseconds(after)
    .toZonedDateTimeISO(TIME_ZONE)
    .toPlainDate();
  const time = new Temporal.PlainTime(
    Math.floor(settings.pay_minute / 60),
    settings.pay_minute % 60,
  );
  for (let i = 0; i <= 8; i++) {
    const date = start.add({ days: i });
    if (date.dayOfWeek !== settings.pay_weekday) {
      continue;
    }
    const at = date.toZonedDateTime({ timeZone: TIME_ZONE, plainTime: time }).epochMilliseconds;
    if (at > after) {
      return at;
    }
  }
  throw new Error("couldn't find the next payday");
}

interface KidRow {
  id: number;
  name: string;
  allowance: number;
}

interface ChoreLogRow {
  id: number;
  kid_id: number;
  tokens: number;
}

export interface PayrollResult {
  period_start: number;
  period_end: number;
  paychecks: Array<{ kid_id: number; name: string; gross: number; tax: number; net: number }>;
}

// Pays every kid for the period from the end of the last one up to `end`:
// allowance plus unpaid chores, minus tax. Kids with nothing to be paid are
// skipped. Everything is saved in one transaction.
export async function runPayroll(
  db: D1Database,
  end: number,
  kind: "scheduled" | "manual",
  now: number = end,
): Promise<PayrollResult> {
  const settings = await loadSettings(db);
  const start = settings.last_period_end;
  if (end <= start) {
    throw new UserError("The last pay period hasn't ended yet.", 409);
  }

  const [kids, logs] = await Promise.all([
    db.prepare("SELECT id, name, allowance FROM kids ORDER BY id").all<KidRow>(),
    db
      .prepare(
        "SELECT id, kid_id, tokens FROM chore_logs WHERE paycheck_id IS NULL AND created_at <= ?",
      )
      .bind(end)
      .all<ChoreLogRow>(),
  ]);

  // Later statements find the new paycheck by its kid and start time, which
  // are unique, since its id isn't known until it's inserted.
  const paycheckId = "(SELECT id FROM paychecks WHERE kid_id = ? AND period_start = ?)";
  const statements: Array<D1PreparedStatement> = [];
  const paychecks: PayrollResult["paychecks"] = [];

  for (const kid of kids.results) {
    const kidLogs = logs.results.filter((log) => log.kid_id === kid.id);
    const chores = kidLogs.reduce((sum, log) => sum + log.tokens, 0);
    const gross = kid.allowance + chores;
    if (gross === 0 && kidLogs.length === 0) {
      continue;
    }
    const { tax, lines } = computeTax(gross, settings.tax_brackets);
    const net = gross - tax;
    paychecks.push({ kid_id: kid.id, name: kid.name, gross, tax, net });

    statements.push(
      db
        .prepare(
          `INSERT INTO paychecks (kid_id, period_start, period_end, allowance, chores, gross, tax, net, kind, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(kid.id, start, end, kid.allowance, chores, gross, tax, net, kind, now),
    );
    for (const line of lines) {
      statements.push(
        db
          .prepare(
            `INSERT INTO paycheck_taxes (paycheck_id, position, floor, ceiling, rate, taxed, tax)
             VALUES (${paycheckId}, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            kid.id,
            start,
            line.position,
            line.floor,
            line.ceiling,
            line.rate,
            line.taxed,
            line.tax,
          ),
      );
    }
    if (kidLogs.length > 0) {
      statements.push(
        db
          .prepare(
            `UPDATE chore_logs SET paycheck_id = ${paycheckId}
             WHERE paycheck_id IS NULL AND id IN (SELECT value FROM json_each(?))`,
          )
          .bind(kid.id, start, JSON.stringify(kidLogs.map((log) => log.id))),
      );
    }
    statements.push(
      db.prepare("UPDATE kids SET cash = cash + ? WHERE id = ?").bind(net, kid.id),
      db
        .prepare(
          `INSERT INTO ledger (kid_id, created_at, type, tokens, note, paycheck_id)
           VALUES (?, ?, 'paycheck', ?, ?, ${paycheckId})`,
        )
        .bind(kid.id, now, net, kind === "manual" ? "Paid early" : null, kid.id, start),
    );
  }

  statements.push(
    db
      .prepare("UPDATE settings SET last_period_end = ? WHERE id = 1 AND last_period_end = ?")
      .bind(end, start),
  );

  try {
    await db.batch(statements);
  } catch (error) {
    // Another payroll run got there first.
    if (isUniqueFailure(error)) {
      throw new UserError("Payroll already ran for this period.", 409);
    }
    throw error;
  }
  return { period_start: start, period_end: end, paychecks };
}

// "Pay now": pays this pay period's paychecks early. The period still ends on
// its scheduled payday, which then passes without paying anyone again, so
// nobody gets two allowances in one period.
export async function payEarly(db: D1Database, now: number): Promise<PayrollResult> {
  const payday = nextPayday(await loadSettings(db));
  return runPayroll(db, payday, "manual", now);
}
