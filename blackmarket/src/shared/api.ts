// The shapes the API sends back, shared with the admin UI.
// Times are UTC milliseconds; shares are millionths (micro-shares).

import type { TaxBracket } from "./tax";

export interface KidSummary {
  id: number;
  name: string;
  allowance: number;
  cash: number;
  micro_shares: number;
  // Shares at the latest price, in whole tokens (rounded down).
  invested: number;
  net_worth: number;
}

export interface PricePoint {
  at: number;
  price: number;
  trend: number;
}

export interface MarketEventSummary {
  id: number;
  started_at: number;
  ends_at: number;
  ended_at: number | null;
  // Fraction below the trend at the bottom, e.g. 0.15.
  depth: number;
  current_dip: number;
  active: boolean;
}

export interface MarketSettings {
  // Percent per month.
  monthly_rate: number;
  events_per_month: number;
  // Typical downturn depth, in percent.
  event_depth: number;
  // 0 (smooth) to 10 (choppy).
  choppiness: number;
}

export interface MarketSummary {
  price: number;
  priced_at: number;
  trend: number;
  day_ago: number | null;
  week_ago: number | null;
  next_tick_at: number;
  settings: MarketSettings;
  active_event: MarketEventSummary | null;
  recent_events: Array<MarketEventSummary>;
}

export interface PendingPay {
  kid_id: number;
  count: number;
  tokens: number;
}

export interface Dashboard {
  kids: Array<KidSummary>;
  market: MarketSummary;
  payroll: { next_payday: number; period_start: number; pending: Array<PendingPay> };
}

export type LedgerType = "paycheck" | "deposit" | "withdrawal" | "adjustment" | "buy" | "sell";

export interface LedgerEntry {
  id: number;
  kid_id: number;
  kid_name: string;
  created_at: number;
  type: LedgerType;
  tokens: number;
  micro_shares: number;
  price: number | null;
  note: string | null;
  paycheck_id: number | null;
}

export interface Chore {
  id: number;
  name: string;
  pay: number;
}

export interface ChoreLog {
  id: number;
  kid_id: number;
  kid_name: string;
  chore_id: number | null;
  description: string;
  tokens: number;
  created_at: number;
  paycheck_id: number | null;
}

export interface Paycheck {
  id: number;
  kid_id: number;
  kid_name: string;
  period_start: number;
  period_end: number;
  allowance: number;
  chores: number;
  gross: number;
  tax: number;
  net: number;
  kind: "scheduled" | "manual";
  created_at: number;
}

export interface PaycheckTax {
  position: number;
  floor: number;
  ceiling: number | null;
  rate: number;
  taxed: number;
  tax: number;
}

export interface PaycheckDetail {
  paycheck: Paycheck;
  taxes: Array<PaycheckTax>;
  chores: Array<ChoreLog>;
}

export interface KidDetail {
  kid: KidSummary;
  price: number;
  ledger: Array<LedgerEntry>;
  paychecks: Array<Paycheck>;
  unpaid: Array<ChoreLog>;
}

export type PayFrequency = "weekly" | "biweekly";

export interface PayrollSettings {
  pay_frequency: PayFrequency;
  pay_weekday: number;
  pay_minute: number;
  tax_brackets: Array<TaxBracket>;
}

export interface SettingsResponse extends PayrollSettings {
  last_period_end: number;
  next_payday: number;
}

export interface PayrollResult {
  period_start: number;
  period_end: number;
  paychecks: Array<{ kid_id: number; name: string; gross: number; tax: number; net: number }>;
}

export interface TradeResult {
  tokens: number;
  microShares: number;
  price: number;
}
