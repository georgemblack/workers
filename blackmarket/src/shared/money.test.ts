import { describe, expect, it } from "vite-plus/test";
import { bracketError, computeTax } from "./tax";
import { MICRO, formatShares, quoteTrade } from "./trade";

const BRACKETS = [
  { floor: 0, rate: 0 },
  { floor: 20, rate: 10 },
  { floor: 50, rate: 25 },
];

describe("computeTax", () => {
  it("taxes each part of a paycheck at its bracket's rate, rounding each down", () => {
    const { tax, lines } = computeTax(60, BRACKETS);
    // 0 on the first 20, 3 on the next 30, 2.5 → 2 on the last 10.
    expect(lines.map((l) => [l.taxed, l.tax])).toEqual([
      [20, 0],
      [30, 3],
      [10, 2],
    ]);
    expect(tax).toBe(5);
  });

  it("stops at the bracket a paycheck doesn't reach", () => {
    expect(computeTax(50, BRACKETS).lines).toHaveLength(2);
    expect(computeTax(15, BRACKETS)).toEqual({
      tax: 0,
      lines: [{ position: 0, floor: 0, ceiling: 20, rate: 0, taxed: 15, tax: 0 }],
    });
  });

  it("records a zero paycheck against the first bracket", () => {
    expect(computeTax(0, BRACKETS).lines).toHaveLength(1);
  });

  it("leaves the top bracket open-ended", () => {
    expect(computeTax(1000, BRACKETS).lines.at(-1)).toMatchObject({
      floor: 50,
      ceiling: null,
      taxed: 950,
    });
  });
});

describe("bracketError", () => {
  it("accepts valid brackets", () => {
    expect(bracketError(BRACKETS)).toBeNull();
  });
  it("needs the first bracket to start at 0 and each to start higher", () => {
    expect(bracketError([{ floor: 5, rate: 0 }])).toMatch(/start at 0/);
    expect(
      bracketError([
        { floor: 0, rate: 0 },
        { floor: 0, rate: 10 },
      ]),
    ).toMatch(/higher/);
    expect(bracketError([{ floor: 0, rate: 120 }])).toMatch(/between 0 and 100/);
  });
});

describe("quoteTrade", () => {
  const base = { price: 12.5, holdingMicro: 4 * MICRO, cash: 100 };

  it("buys by tokens, rounding shares up", () => {
    expect(quoteTrade({ ...base, side: "buy", unit: "tokens", amount: 50 })).toEqual({
      tokens: 50,
      microShares: 4 * MICRO,
    });
    // 10 / 3 = 3.333… shares, rounded up to the next millionth.
    expect(quoteTrade({ ...base, price: 3, side: "buy", unit: "tokens", amount: 10 })).toEqual({
      tokens: 10,
      microShares: 3_333_334,
    });
  });

  it("buys by shares, rounding the cost down", () => {
    // 1.5 × 12.5 = 18.75 → 18 tokens.
    expect(quoteTrade({ ...base, side: "buy", unit: "shares", amount: 1.5 })).toEqual({
      tokens: 18,
      microShares: 1_500_000,
    });
  });

  it("won't spend more cash than the kid has", () => {
    expect(quoteTrade({ ...base, side: "buy", unit: "tokens", amount: 101 })).toEqual({
      error: "That costs 101 tokens, but only 100 are available.",
    });
  });

  it("sells by shares or all, rounding tokens up", () => {
    // 1.5 × 12.5 = 18.75 → 19 tokens.
    expect(quoteTrade({ ...base, side: "sell", unit: "shares", amount: 1.5 })).toEqual({
      tokens: 19,
      microShares: 1_500_000,
    });
    expect(quoteTrade({ ...base, side: "sell", unit: "all", amount: 0 })).toEqual({
      tokens: 50,
      microShares: 4 * MICRO,
    });
  });

  it("sells by tokens, rounding the shares given up down", () => {
    expect(quoteTrade({ ...base, side: "sell", unit: "tokens", amount: 25 })).toEqual({
      tokens: 25,
      microShares: 2 * MICRO,
    });
  });

  it("won't sell more shares than the kid has", () => {
    expect(quoteTrade({ ...base, side: "sell", unit: "tokens", amount: 51 })).toEqual({
      error: "Only 4 shares (worth 50 tokens) to sell.",
    });
  });

  it("rejects fractional tokens and empty trades", () => {
    expect(quoteTrade({ ...base, side: "buy", unit: "tokens", amount: 1.5 })).toHaveProperty(
      "error",
    );
    expect(quoteTrade({ ...base, side: "buy", unit: "shares", amount: 0.01 })).toHaveProperty(
      "error",
    );
    expect(
      quoteTrade({ ...base, holdingMicro: 0, side: "sell", unit: "all", amount: 0 }),
    ).toHaveProperty("error");
  });
});

describe("formatShares", () => {
  it("shows up to four decimals without trailing zeros", () => {
    expect(formatShares(3_870_000)).toBe("3.87");
    expect(formatShares(10 * MICRO)).toBe("10");
    expect(formatShares(0)).toBe("0");
  });
});
