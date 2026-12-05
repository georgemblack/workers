// Moving tokens and shares in and out of kids' accounts. Every change adds a
// ledger row and updates the kid's running totals in one transaction. The
// database refuses any change that would take a total below zero.

import { UserError, isCheckFailure } from "./errors";
import { latestPrice } from "./market-store";
import { quoteTrade } from "./shared/trade";
import type { TradeSide, TradeUnit } from "./shared/trade";

export interface Kid {
  id: number;
  name: string;
  allowance: number;
  cash: number;
  micro_shares: number;
  created_at: number;
}

export async function getKid(db: D1Database, id: number): Promise<Kid> {
  const kid = await db.prepare("SELECT * FROM kids WHERE id = ?").bind(id).first<Kid>();
  if (!kid) {
    throw new UserError("That kid doesn't exist.", 404);
  }
  return kid;
}

interface Entry {
  type: "deposit" | "withdrawal" | "adjustment" | "buy" | "sell";
  tokens: number;
  microShares?: number;
  price?: number;
  note?: string | null;
}

async function record(db: D1Database, kidId: number, entry: Entry, now: number) {
  const microShares = entry.microShares ?? 0;
  try {
    await db.batch([
      db
        .prepare("UPDATE kids SET cash = cash + ?, micro_shares = micro_shares + ? WHERE id = ?")
        .bind(entry.tokens, microShares, kidId),
      db
        .prepare(
          `INSERT INTO ledger (kid_id, created_at, type, tokens, micro_shares, price, note)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          kidId,
          now,
          entry.type,
          entry.tokens,
          microShares,
          entry.price ?? null,
          entry.note ?? null,
        ),
    ]);
  } catch (error) {
    if (isCheckFailure(error)) {
      throw new UserError("That would take the balance below zero.");
    }
    throw error;
  }
}

// Deposits and withdrawals of physical tokens, and corrections. `tokens` is
// always positive for deposits and withdrawals; adjustments can go either way
// and need a note saying why.
export async function bank(
  db: D1Database,
  kidId: number,
  {
    type,
    tokens,
    note,
  }: { type: "deposit" | "withdrawal" | "adjustment"; tokens: number; note: string | null },
  now: number,
) {
  const kid = await getKid(db, kidId);
  if (!Number.isInteger(tokens) || tokens === 0) {
    throw new UserError("Enter a whole number of tokens.");
  }
  if (type !== "adjustment" && tokens < 0) {
    throw new UserError("Enter a positive number of tokens.");
  }
  if (type === "adjustment" && !note?.trim()) {
    throw new UserError("Add a note saying what the adjustment is for.");
  }
  const change = type === "withdrawal" ? -tokens : tokens;
  if (kid.cash + change < 0) {
    throw new UserError(`${kid.name} only has ${kid.cash} tokens.`);
  }
  await record(db, kidId, { type, tokens: change, note }, now);
}

// Buys or sells Black Market shares at the latest price. `price` is the price
// the trade was reviewed at; if the market has moved since, nothing happens.
export async function trade(
  db: D1Database,
  kidId: number,
  {
    side,
    unit,
    amount,
    price,
  }: { side: TradeSide; unit: TradeUnit; amount: number; price: number },
  now: number,
) {
  const [kid, latest] = await Promise.all([getKid(db, kidId), latestPrice(db)]);
  if (latest.price !== price) {
    throw new UserError(
      `The price just changed to ${latest.price.toFixed(2)}. Review the trade again.`,
      409,
    );
  }
  const quote = quoteTrade({
    side,
    unit,
    amount,
    price: latest.price,
    holdingMicro: kid.micro_shares,
    cash: kid.cash,
  });
  if ("error" in quote) {
    throw new UserError(quote.error);
  }
  const sign = side === "buy" ? 1 : -1;
  await record(
    db,
    kidId,
    {
      type: side,
      tokens: -sign * quote.tokens,
      microShares: sign * quote.microShares,
      price: latest.price,
    },
    now,
  );
  return { ...quote, price: latest.price };
}
