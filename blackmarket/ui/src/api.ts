// Small wrappers around the worker's JSON API, plus the TanStack Query keys
// used to cache what it returns.

import type {
  Chore,
  ChoreLog,
  Dashboard,
  KidDetail,
  KidSummary,
  LedgerEntry,
  MarketSettings,
  MarketSummary,
  Paycheck,
  PaycheckDetail,
  PayrollResult,
  PayrollSettings,
  PricePoint,
  SettingsResponse,
  TradeResult,
} from "../../src/shared/api";
import type { TradeSide, TradeUnit } from "../../src/shared/trade";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// Called after every successful change, so main.tsx can refresh what's on screen.
let afterChange: () => void = () => {};
export function onChange(callback: () => void) {
  afterChange = callback;
}

async function request<T>(method: string, url: string, data?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: data === undefined ? {} : { "content-type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: "manual",
  });
  // When the Access sign-in expires, Access redirects API calls to its login
  // page. Reloading the page goes through that sign-in, then comes back here.
  if (response.type === "opaqueredirect") {
    window.location.reload();
    throw new ApiError("Signing in again…", 401);
  }
  const body: unknown = await response.json().catch(() => ({}));
  // A conflict means something on screen is out of date, like a share price
  // that moved while a trade was being reviewed, so refresh it.
  if (response.status === 409) {
    afterChange();
  }
  if (!response.ok) {
    const error = typeof body === "object" && body !== null && "error" in body ? body.error : null;
    throw new ApiError(
      typeof error === "string" ? error : `HTTP ${response.status}`,
      response.status,
    );
  }
  if (method !== "GET") {
    afterChange();
  }
  // The API is this same worker, so a successful response has the shape the caller expects.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return body as T;
}

const get = <T>(url: string) => request<T>("GET", url);
const post = <T = { ok: true }>(url: string, data?: unknown) => request<T>("POST", url, data);
const patch = <T = { ok: true }>(url: string, data: unknown) => request<T>("PATCH", url, data);
const del = (url: string) => request<{ ok: true }>("DELETE", url);

export type HistoryRange = "1d" | "1w" | "1m" | "all";

export const api = {
  dashboard: () => get<Dashboard>("/api/dashboard"),
  market: () => get<MarketSummary>("/api/market"),
  history: (range: HistoryRange) =>
    get<{ points: Array<PricePoint> }>(`/api/market/history?range=${range}`),
  updateMarket: (settings: MarketSettings) => patch("/api/market/settings", settings),
  setPrice: (price: number) => post("/api/market/price", { price }),

  kids: () => get<{ kids: Array<KidSummary>; price: number }>("/api/kids"),
  kid: (id: number) => get<KidDetail>(`/api/kids/${id}`),
  addKid: (kid: { name: string; allowance: number }) => post<{ id: number }>("/api/kids", kid),
  updateKid: (id: number, kid: { name: string; allowance: number }) =>
    patch(`/api/kids/${id}`, kid),
  deleteKid: (id: number) => del(`/api/kids/${id}`),
  bank: (
    id: number,
    entry: { type: "deposit" | "withdrawal" | "adjustment"; tokens: number; note: string | null },
  ) => post(`/api/kids/${id}/bank`, entry),
  trade: (id: number, order: { side: TradeSide; unit: TradeUnit; amount: number; price: number }) =>
    post<TradeResult>(`/api/kids/${id}/trade`, order),

  ledger: () => get<{ entries: Array<LedgerEntry> }>("/api/ledger"),

  chores: () => get<{ chores: Array<Chore>; unpaid: Array<ChoreLog> }>("/api/chores"),
  addChore: (chore: { name: string; pay: number }) => post("/api/chores", chore),
  updateChore: (id: number, chore: { name: string; pay: number }) =>
    patch(`/api/chores/${id}`, chore),
  deleteChore: (id: number) => del(`/api/chores/${id}`),
  logChore: (
    log:
      | { kid_id: number; chore_id: number }
      | { kid_id: number; description: string; tokens: number },
  ) =>
    post<{ id: number; kid_name: string; description: string; tokens: number }>(
      "/api/chore-logs",
      log,
    ),
  updateChoreLog: (id: number, log: { description: string; tokens: number }) =>
    patch(`/api/chore-logs/${id}`, log),
  deleteChoreLog: (id: number) => del(`/api/chore-logs/${id}`),

  paychecks: () => get<{ paychecks: Array<Paycheck> }>("/api/paychecks"),
  paycheck: (id: number) => get<PaycheckDetail>(`/api/paychecks/${id}`),
  payNow: () => post<PayrollResult>("/api/payroll/run"),

  settings: () => get<SettingsResponse>("/api/settings"),
  updateSettings: (settings: PayrollSettings) => patch<SettingsResponse>("/api/settings", settings),
};

// Query keys. After any change, every query is refetched (see onChange), so
// these only need to be unique.
export const keys = {
  dashboard: ["dashboard"],
  market: ["market"],
  history: (range: HistoryRange) => ["history", range],
  kids: ["kids"],
  kid: (id: number) => ["kid", id],
  ledger: ["ledger"],
  chores: ["chores"],
  paychecks: ["paychecks"],
  paycheck: (id: number) => ["paycheck", id],
  settings: ["settings"],
};
