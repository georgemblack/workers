// Progressive tax, used by payroll and shown in the admin UI.
//
// Each bracket says "from this many tokens up, tax at this rate". Only the
// part of a paycheck inside a bracket is taxed at that bracket's rate. With
// brackets 0% from 0, 10% from 20 and 25% from 50, a paycheck of 60 pays
// 0 on the first 20, 10% of the next 30 (3) and 25% of the last 10 (2.5).
// Each bracket's tax is rounded down, in the kid's favor, so that's 5.

export interface TaxBracket {
  floor: number;
  rate: number;
}

export interface TaxLine {
  position: number;
  floor: number;
  // Null for the top bracket, which has no limit.
  ceiling: number | null;
  rate: number;
  taxed: number;
  tax: number;
}

// Problems with a set of brackets, or null if they're fine.
export function bracketError(brackets: Array<TaxBracket>): string | null {
  if (brackets.length === 0) {
    return "Add at least one bracket.";
  }
  if (brackets[0].floor !== 0) {
    return "The first bracket must start at 0.";
  }
  for (const [i, b] of brackets.entries()) {
    if (!Number.isInteger(b.floor) || b.floor < 0) {
      return "Bracket starting points must be whole numbers of tokens.";
    }
    if (!(b.rate >= 0 && b.rate <= 100)) {
      return "Rates must be between 0 and 100 percent.";
    }
    if (i > 0 && b.floor <= brackets[i - 1].floor) {
      return "Each bracket must start higher than the one before it.";
    }
  }
  return null;
}

export interface TaxResult {
  tax: number;
  lines: Array<TaxLine>;
}

// The tax on one paycheck. Returns a line for every bracket the paycheck reached.
export function computeTax(gross: number, brackets: Array<TaxBracket>): TaxResult {
  const lines: Array<TaxLine> = [];
  for (const [position, bracket] of brackets.entries()) {
    if (gross <= bracket.floor && !(bracket.floor === 0 && gross === 0)) {
      break;
    }
    const ceiling = brackets[position + 1]?.floor ?? null;
    const taxed = Math.max(0, Math.min(gross, ceiling ?? gross) - bracket.floor);
    // The small nudge stops floating point turning an exact 3 into 2.9999….
    const tax = Math.floor((taxed * bracket.rate) / 100 + 1e-9);
    lines.push({ position, floor: bracket.floor, ceiling, rate: bracket.rate, taxed, tax });
  }
  return { tax: lines.reduce((sum, line) => sum + line.tax, 0), lines };
}
