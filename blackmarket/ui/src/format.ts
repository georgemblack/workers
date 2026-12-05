// Formatting for numbers and times. Times are always shown in Central time,
// the household's time zone, wherever the phone happens to be.

import type { LedgerType } from "../../src/shared/api";

const TIME_ZONE = "America/Chicago";

export function tokens(n: number): string {
  return `${n.toLocaleString()} ${Math.abs(n) === 1 ? "token" : "tokens"}`;
}

export function signed(n: number): string {
  return n > 0 ? `+${n.toLocaleString()}` : n.toLocaleString();
}

export function price(p: number): string {
  return p.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function percent(fraction: number, digits = 1): string {
  return `${(fraction * 100).toFixed(digits)}%`;
}

// The change from `before` to `after` as a signed percentage, e.g. "+2.3%".
export function change(after: number, before: number | null): string | null {
  if (before === null || before === 0) {
    return null;
  }
  const pct = ((after - before) / before) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

const dateTime = new Intl.DateTimeFormat(undefined, {
  timeZone: TIME_ZONE,
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const dateOnly = new Intl.DateTimeFormat(undefined, {
  timeZone: TIME_ZONE,
  month: "short",
  day: "numeric",
});

const weekdayTime = new Intl.DateTimeFormat(undefined, {
  timeZone: TIME_ZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export const when = (ms: number) => dateTime.format(ms);
export const day = (ms: number) => dateOnly.format(ms);
export const weekdayWhen = (ms: number) => weekdayTime.format(ms);

export function period(start: number, end: number): string {
  return `${day(start)} – ${day(end)}`;
}

export const LEDGER_LABELS: Record<LedgerType, string> = {
  paycheck: "Paycheck",
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  adjustment: "Adjustment",
  buy: "Bought shares",
  sell: "Sold shares",
};

export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

// 1020 → "17:00", for a time input.
export function minuteToTime(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

export function timeToMinute(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) {
    return null;
  }
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute < 24 * 60 ? minute : null;
}

// Parses a whole number typed into a field, or null if it isn't one.
export function wholeNumber(text: string): number | null {
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isInteger(n) ? n : null;
}

export function decimal(text: string): number | null {
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(n) ? n : null;
}
