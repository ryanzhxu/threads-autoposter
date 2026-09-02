import { createRequire } from "node:module";
import type { D1Database, D1PreparedStatement, D1Result } from "../../worker/types.js";

interface SqliteStatement {
  all(...parameters: unknown[]): unknown[];
  get(...parameters: unknown[]): unknown;
  run(...parameters: unknown[]): { changes?: number | bigint };
}

interface SqliteDatabase {
  exec(statement: string): void;
  prepare(statement: string): SqliteStatement;
  close(): void;
}

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (filename: string) => SqliteDatabase;
};

export type TestD1 = D1Database & { exec(sql: string): void; close(): void };

class FakeStatement implements D1PreparedStatement {
  constructor(
    private readonly statement: SqliteStatement,
    private readonly values: unknown[] = []
  ) {}

  // Returns a new instance so a reused prepared statement never inherits
  // the previous call's bindings.
  bind(...values: unknown[]): D1PreparedStatement {
    return new FakeStatement(this.statement, values);
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return { results: this.statement.all(...this.values) as T[] };
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    return (this.statement.get(...this.values) as T | undefined) ?? null;
  }

  async run(): Promise<D1Result> {
    const meta = this.statement.run(...this.values);
    return { results: [], meta: { changes: Number(meta.changes ?? 0) } };
  }
}

export function createTestD1(): TestD1 {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON;");

  return {
    exec: (sql: string) => database.exec(sql),
    close: () => database.close(),
    prepare: (sql: string) => new FakeStatement(database.prepare(sql)),
    // Wrapped in a transaction so a mid-batch failure rolls back every
    // statement already applied, matching D1's atomic batch semantics.
    batch: async (statements: D1PreparedStatement[]): Promise<D1Result[]> => {
      const results: D1Result[] = [];
      database.exec("BEGIN");
      try {
        for (const statement of statements) {
          results.push(await statement.run());
        }
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    }
  };
}
