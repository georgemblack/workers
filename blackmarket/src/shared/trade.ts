// How buying and selling Black Market shares turns into tokens and shares.
// Used by the API to make trades, and by the admin UI to preview them.
//
// Tokens are whole numbers; shares are kept in millionths ("micro-shares").
// Whenever a trade doesn't divide evenly, it's rounded in the kid's favor.

export const MICRO = 1_000_000;

export type TradeSide = "buy" | "sell";
// What the amount is measured in. "all" sells every share the kid has.
export type TradeUnit = "tokens" | "shares" | "all";

export interface Quote {
  // Tokens the kid pays (buy) or receives (sell).
  tokens: number;
  microShares: number;
}

// Room for floating point error when rounding, e.g. 2.0000000001 → 2.
const EPSILON = 1e-9;

export function toMicro(shares: number): number {
  return Math.round(shares * MICRO);
}

export function fromMicro(micro: number): number {
  return micro / MICRO;
}

// Works out a trade, or returns an error message explaining why it can't happen.
export function quoteTrade({
  side,
  unit,
  amount,
  price,
  holdingMicro,
  cash,
}: {
  side: TradeSide;
  unit: TradeUnit;
  amount: number;
  price: number;
  holdingMicro: number;
  cash: number;
}): Quote | { error: string } {
  if (!(price > 0)) {
    return { error: "The market has no price yet." };
  }
  if (unit !== "all" && !(amount > 0)) {
    return { error: "Enter an amount above zero." };
  }
  if (unit === "tokens" && !Number.isInteger(amount)) {
    return { error: "Tokens must be a whole number." };
  }

  let quote: Quote;
  if (side === "buy") {
    if (unit === "all") {
      return { error: "Choose how much to buy." };
    }
    quote =
      unit === "tokens"
        ? // Spend exactly this many tokens; round the shares up.
          { tokens: amount, microShares: Math.ceil((amount / price) * MICRO - EPSILON) }
        : // Buy exactly this many shares; round the cost down.
          {
            tokens: Math.floor(fromMicro(toMicro(amount)) * price + EPSILON),
            microShares: toMicro(amount),
          };
    if (quote.tokens < 1) {
      return { error: "That's less than one token's worth." };
    }
    if (quote.tokens > cash) {
      return { error: `That costs ${quote.tokens} tokens, but only ${cash} are available.` };
    }
  } else {
    if (unit === "tokens") {
      // Receive exactly this many tokens; round the shares given up down.
      quote = { tokens: amount, microShares: Math.floor((amount / price) * MICRO + EPSILON) };
    } else {
      // Sell exactly these shares (or all of them); round the tokens up.
      const microShares = unit === "all" ? holdingMicro : toMicro(amount);
      quote = { tokens: Math.ceil(fromMicro(microShares) * price - EPSILON), microShares };
    }
    if (quote.microShares < 1) {
      return {
        error: unit === "all" ? "There are no shares to sell." : "That's too small to sell.",
      };
    }
    if (quote.microShares > holdingMicro) {
      const worth = Math.ceil(fromMicro(holdingMicro) * price - EPSILON);
      return {
        error: `Only ${formatShares(holdingMicro)} shares (worth ${worth} tokens) to sell.`,
      };
    }
  }
  return quote;
}

// The value of some shares in whole tokens, rounded down. Used for display only.
export function sharesValue(micro: number, price: number): number {
  return Math.floor(fromMicro(micro) * price + EPSILON);
}

// e.g. 3.871234 → "3.8712". Shown to four decimal places, without trailing zeros.
export function formatShares(micro: number): string {
  return fromMicro(micro)
    .toFixed(4)
    .replace(/\.?0+$/, "");
}
