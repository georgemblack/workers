// A stand-in for D1 in tests, backed by Node's built-in SQLite with the real
// migrations applied. Supports the parts of the D1 API this worker uses.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

type Args = Array<SQLInputValue>;

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    readonly args: Args = [],
  ) {}

  bind(...args: Args) {
    return new Statement(this.db, this.sql, args);
  }

  first<T>(): Promise<T | null> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return Promise.resolve((this.db.prepare(this.sql).get(...this.args) as T | undefined) ?? null);
  }

  all<T>(): Promise<{ results: Array<T> }> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return Promise.resolve({ results: this.db.prepare(this.sql).all(...this.args) as Array<T> });
  }

  run() {
    const result = this.db.prepare(this.sql).run(...this.args);
    return Promise.resolve({ meta: { changes: Number(result.changes) } });
  }
}

export function testDb(): D1Database {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const dir = join(import.meta.dirname, "..", "migrations");
  for (const file of readdirSync(dir).toSorted()) {
    db.exec(readFileSync(join(dir, file), "utf8"));
  }
  const d1 = {
    prepare: (sql: string) => new Statement(db, sql),
    // Like D1, a batch runs in one transaction: all of it or none of it.
    async batch(statements: Array<Statement>) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) {
          results.push(await statement.run());
        }
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  // Only the methods above are used by the code under test.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions
  return d1 as unknown as D1Database;
}
