// Runs every 15 minutes (see the cron trigger in cloudflare.config.ts) and
// does whatever is due: moving the market, and paying everyone on payday.
// Each job decides for itself whether it's due, so a missed or doubled cron
// run does no harm.

import { loadState, tick, tickDue } from "./market-store";
import { loadSettings, nextPayday, runPayroll } from "./payroll";

export async function runScheduled(db: D1Database, now: number): Promise<void> {
  try {
    const state = await loadState(db);
    if (tickDue(state, now)) {
      const next = await tick(db, now);
      if (next) {
        console.log("market tick", { price: next.price, downturn: next.event !== null });
      }
    }
  } catch (error) {
    console.error("market tick failed", error);
  }

  try {
    const settings = await loadSettings(db);
    const payday = nextPayday(settings);
    if (now >= payday) {
      const result = await runPayroll(db, payday, "scheduled", now);
      console.log("payroll ran", { paychecks: result.paychecks.length });
    }
  } catch (error) {
    console.error("payroll failed", error);
  }
}
