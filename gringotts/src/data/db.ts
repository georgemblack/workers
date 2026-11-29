import { createServerFn } from "@tanstack/react-start";
import { env } from "cloudflare:workers";

import { applyImportRules } from "@/lib/ImportRules";
import { process } from "@/lib/Process";
import type { Account, DBResult, MonthSummary, Rule, Summary, Transaction } from "@/lib/Types";
import {
  Category,
  Group,
  Groups,
  Month,
  getCategoryGroup,
  getMonthNumber,
  isAccount,
} from "@/lib/Types";
import { validRule, validTransaction } from "@/lib/Validate";

export interface TransactionFilter {
  month?: number;
  year?: number;
  tag?: string;
  category?: string;
  account?: string;
  skipped?: boolean;
  reviewed?: boolean;
}

interface TransactionRow {
  id: number;
  key: string;
  day: number;
  month: number;
  year: number;
  amount: number;
  credit: number;
  merchant: string | null;
  category: string | null;
  account: Account;
  description: string;
  notes: string | null;
  tags: string | null;
  skipped: number;
  reviewed: number;
}

interface RuleRow {
  id: number;
  merchant: string;
  category: string;
}

function rowToTransaction(row: TransactionRow): Transaction {
  return {
    id: row.id,
    key: row.key,
    day: row.day,
    month: row.month,
    year: row.year,
    amount: row.amount,
    credit: row.credit,
    merchant: row.merchant,
    category: row.category,
    account: row.account,
    description: row.description,
    notes: row.notes,
    tags: row.tags ? parseTags(row.tags) : null,
    skipped: row.skipped,
    reviewed: row.reviewed,
  };
}

// Tags are stored as a JSON array of strings.
function parseTags(json: string): Array<string> {
  const parsed: unknown = JSON.parse(json);
  return Array.isArray(parsed)
    ? parsed.filter((tag: unknown): tag is string => typeof tag === "string")
    : [];
}

function rowToRule(row: RuleRow): Rule {
  return {
    id: row.id,
    merchant: row.merchant,
    category: row.category,
  };
}

const INSERT_TRANSACTION_SQL = `INSERT INTO transactions (key, day, month, year, amount, credit, merchant, category, account, description, notes, tags, skipped, reviewed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function bindTransaction(tx: Transaction) {
  return [
    tx.key,
    tx.day,
    tx.month,
    tx.year,
    tx.amount,
    tx.credit,
    tx.merchant,
    tx.category,
    tx.account,
    tx.description,
    tx.notes,
    tx.tags ? JSON.stringify(tx.tags) : null,
    tx.skipped,
    tx.reviewed,
  ];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

// Merchants

export const getMerchants = createServerFn({ method: "GET" }).handler(
  async (): Promise<Array<string>> => {
    const result = await env.DB.prepare(
      "SELECT DISTINCT merchant FROM transactions WHERE merchant IS NOT NULL ORDER BY merchant",
    ).all<{ merchant: string }>();
    return result.results.map((row) => row.merchant);
  },
);

// Rules

export const getRule = createServerFn({ method: "GET" })
  .validator((merchant: string) => merchant)
  .handler(async ({ data: merchant }): Promise<Rule | null> => {
    const result = await env.DB.prepare("SELECT * FROM rules WHERE merchant = ?")
      .bind(merchant)
      .first<RuleRow>();
    return result ? rowToRule(result) : null;
  });

export const getRules = createServerFn({ method: "GET" }).handler(
  async (): Promise<Array<Rule>> => {
    const result = await env.DB.prepare("SELECT * FROM rules ORDER BY merchant").all<RuleRow>();
    return result.results.map(rowToRule);
  },
);

export const saveRule = createServerFn({ method: "POST" })
  .validator((rule: { merchant: string; category: string }) => rule)
  .handler(async ({ data: rule }): Promise<DBResult> => {
    if (
      !validRule({
        merchant: rule.merchant,
        category: rule.category,
      })
    ) {
      return { success: false, message: "Error saving rule: invalid rule" };
    }
    try {
      await env.DB.prepare("INSERT INTO rules (merchant, category) VALUES (?, ?)")
        .bind(rule.merchant, rule.category)
        .run();
      return { success: true, message: "Saved rule" };
    } catch (error) {
      return { success: false, message: `Error saving rule: ${errorMessage(error)}` };
    }
  });

export const deleteRule = createServerFn({ method: "POST" })
  .validator((id: number) => id)
  .handler(async ({ data: id }): Promise<void> => {
    await env.DB.prepare("DELETE FROM rules WHERE id = ?").bind(id).run();
  });

// Transactions

export const getTransactions = createServerFn({ method: "GET" })
  .validator((filter: TransactionFilter) => filter)
  .handler(async ({ data: filter }): Promise<Array<Transaction>> => {
    const conditions: Array<string> = [];
    const params: Array<unknown> = [];

    if (filter.month !== undefined) {
      conditions.push("month = ?");
      params.push(filter.month);
    }
    if (filter.year !== undefined) {
      conditions.push("year = ?");
      params.push(filter.year);
    }
    if (filter.skipped !== undefined) {
      conditions.push("skipped = ?");
      params.push(filter.skipped ? 1 : 0);
    }
    if (filter.reviewed !== undefined) {
      conditions.push("reviewed = ?");
      params.push(filter.reviewed ? 1 : 0);
    }
    if (filter.category !== undefined) {
      conditions.push("category = ?");
      params.push(filter.category);
    }
    if (filter.account !== undefined) {
      conditions.push("account = ?");
      params.push(filter.account);
    }

    let sql = "SELECT * FROM transactions";
    if (conditions.length > 0) {
      sql += " WHERE " + conditions.join(" AND ");
    }
    sql += " ORDER BY month, day";

    const result = await env.DB.prepare(sql)
      .bind(...params)
      .all<TransactionRow>();
    let transactions = result.results.map(rowToTransaction);

    const tag = filter.tag;
    if (tag) {
      transactions = transactions.filter((t: Transaction) => t.tags?.includes(tag));
    }

    return transactions;
  });

export const saveTransaction = createServerFn({ method: "POST" })
  .validator((tx: Transaction) => tx)
  .handler(async ({ data: tx }): Promise<DBResult> => {
    if (!validTransaction(tx)) {
      return {
        success: false,
        message: "Error saving transaction: invalid transaction",
      };
    }
    try {
      await env.DB.prepare(INSERT_TRANSACTION_SQL)
        .bind(...bindTransaction(tx))
        .run();
      return { success: true, message: "Saved transaction" };
    } catch (error) {
      return { success: false, message: `Error saving transaction: ${errorMessage(error)}` };
    }
  });

function buildMessage(
  savedCount: number,
  skippedCount: number,
  processResult: { invalidCount: number; mergedCount: number },
): string {
  const parts: Array<string> = [];
  parts.push(`Imported ${savedCount} transactions`);
  if (skippedCount > 0) {
    parts.push(`${skippedCount} duplicates skipped`);
  }
  if (processResult.mergedCount > 0) {
    parts.push(`${processResult.mergedCount} merged`);
  }
  if (processResult.invalidCount > 0) {
    parts.push(`${processResult.invalidCount} invalid`);
  }
  return parts.join(", ");
}

export const importCSV = createServerFn({ method: "POST" })
  .validator((input: { csv: string; account: string }) => {
    if (!isAccount(input.account)) {
      throw new Error(`Unknown account: ${input.account}`);
    }
    return { csv: input.csv, account: input.account };
  })
  .handler(async ({ data: { csv, account } }): Promise<string> => {
    const processResult = process(csv, account);

    const invalid = processResult.transactions.filter((t) => !validTransaction(t));
    if (invalid.length > 0) {
      return `Error: ${invalid.length} transactions are not valid`;
    }

    // Filter out transactions whose keys already exist in the database
    const allKeys = processResult.transactions.map((tx) => tx.key);
    const existingKeys = new Set<string>();
    const BATCH_LIMIT = 100;
    for (let i = 0; i < allKeys.length; i += BATCH_LIMIT) {
      const batch = allKeys.slice(i, i + BATCH_LIMIT);
      const placeholders = batch.map(() => "?").join(", ");
      const result = await env.DB.prepare(
        `SELECT key FROM transactions WHERE key IN (${placeholders})`,
      )
        .bind(...batch)
        .all<{ key: string }>();
      for (const row of result.results) {
        existingKeys.add(row.key);
      }
    }

    const newTransactions = processResult.transactions.filter((tx) => !existingKeys.has(tx.key));
    const skippedCount = processResult.transactions.length - newTransactions.length;

    if (newTransactions.length === 0) {
      return buildMessage(0, skippedCount, processResult);
    }

    // Apply pre-import rules to auto-populate known transactions
    const { unmatched } = applyImportRules(newTransactions);

    try {
      const stmts = newTransactions.map((tx) =>
        env.DB.prepare(INSERT_TRANSACTION_SQL).bind(...bindTransaction(tx)),
      );
      await env.DB.batch(stmts);
    } catch (error) {
      return `Error saving transactions: ${errorMessage(error)}`;
    }

    // Queue merchant suggestion jobs for unmatched transactions missing a merchant
    const toQueue = unmatched.filter((tx) => !tx.merchant);
    for (let i = 0; i < toQueue.length; i += BATCH_LIMIT) {
      try {
        await env.QUEUE.sendBatch(
          toQueue.slice(i, i + BATCH_LIMIT).map((tx) => ({
            body: { key: tx.key, description: tx.description },
          })),
        );
      } catch (error) {
        console.error(`Error queuing merchant suggestions: ${errorMessage(error)}`);
      }
    }

    return buildMessage(newTransactions.length, skippedCount, processResult);
  });

export const requeueUnreviewedTransactions = createServerFn({ method: "POST" }).handler(
  async (): Promise<string> => {
    const result = await env.DB.prepare(
      "SELECT key, description FROM transactions WHERE reviewed = 0 ORDER BY id",
    ).all<{ key: string; description: string }>();

    if (result.results.length === 0) {
      return "No un-reviewed transactions to re-queue";
    }

    const BATCH_LIMIT = 100;
    let queuedCount = 0;

    try {
      for (let i = 0; i < result.results.length; i += BATCH_LIMIT) {
        const batch = result.results.slice(i, i + BATCH_LIMIT);
        await env.QUEUE.sendBatch(
          batch.map((transaction) => ({
            body: {
              key: transaction.key,
              description: transaction.description,
            },
          })),
        );
        queuedCount += batch.length;
      }
    } catch (error) {
      return `Re-queued ${queuedCount} transactions before an error occurred: ${errorMessage(error)}`;
    }

    return `Re-queued ${queuedCount} un-reviewed transactions`;
  },
);

export const updateTransaction = createServerFn({ method: "POST" })
  .validator((tx: Transaction) => tx)
  .handler(async ({ data: tx }): Promise<DBResult> => {
    if (!tx.id) {
      return {
        success: false,
        message: "Error updating transaction: no id",
      };
    }
    if (!validTransaction(tx)) {
      return {
        success: false,
        message: "Error updating transaction: invalid transaction",
      };
    }
    try {
      await env.DB.prepare(
        `UPDATE transactions SET key = ?, day = ?, month = ?, year = ?, amount = ?, credit = ?, merchant = ?, category = ?, account = ?, description = ?, notes = ?, tags = ?, skipped = ?, reviewed = ? WHERE id = ?`,
      )
        .bind(...bindTransaction(tx), tx.id)
        .run();
      return { success: true, message: "Transaction updated" };
    } catch (error) {
      return {
        success: false,
        message: `Error updating transaction: ${errorMessage(error)}`,
      };
    }
  });

export const deleteTransaction = createServerFn({ method: "POST" })
  .validator((id: number) => id)
  .handler(async ({ data: id }): Promise<void> => {
    await env.DB.prepare("DELETE FROM transactions WHERE id = ?").bind(id).run();
  });

// Summary

export const getSummary = createServerFn({ method: "GET" })
  .validator((year: number) => year)
  .handler(async ({ data: year }): Promise<Summary> => {
    const dbResult = await env.DB.prepare(
      "SELECT * FROM transactions WHERE year = ? AND skipped = 0 AND reviewed = 1",
    )
      .bind(year)
      .all<TransactionRow>();
    const transactions = dbResult.results.map(rowToTransaction);

    const result: Summary = { items: [] };

    for (const month of Object.values(Month)) {
      const newItem: MonthSummary = {
        month,
        categories: [],
        groups: [],
        totals: { income: 0, spending: 0, expected: 0 },
      };

      const transactionsForMonth = transactions.filter(
        (t: Transaction) => t.month === getMonthNumber(month),
      );

      const income = transactionsForMonth
        .filter((t: Transaction) => getCategoryGroup(t.category) === Group.INCOME)
        .reduce((acc: number, t: Transaction) => acc + t.amount, 0);

      const spending = transactionsForMonth
        .filter((t: Transaction) => {
          const group = getCategoryGroup(t.category);
          return group === Group.ESSENTIAL || group === Group.ELECTIVE;
        })
        .reduce((acc: number, t: Transaction) => acc + t.amount, 0);

      newItem.totals = {
        income,
        spending,
        expected: income * 0.2,
      };

      Object.values(Category).forEach((category: Category) => {
        const total = transactionsForMonth
          .filter((t: Transaction) => t.category === category)
          .reduce((acc: number, t: Transaction) => acc + t.amount, 0);
        newItem.categories.push({ category, total });
      });

      Object.values(Groups).forEach((group) => {
        const total = newItem.categories
          .filter((c) => Groups[c.category] === group)
          .reduce((acc, c) => acc + c.total, 0);
        newItem.groups.push({
          group,
          total,
          expected: expectedBudget(income, group),
        });
      });

      result.items.push(newItem);
    }

    return result;
  });

function expectedBudget(total: number, group: Group): number {
  switch (group) {
    case Group.ESSENTIAL:
      return total * 0.5;
    case Group.ELECTIVE:
      return total * 0.3;
    case Group.INCOME:
    case Group.INVESTMENT:
      return 0;
  }
}
