import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { TestD1 } from "./d1.js";

export const MIGRATIONS_DIR = join(import.meta.dirname, "..", "..", "migrations");

export function applyAllMigrations(db: TestD1): string[] {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    try {
      db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    } catch (error) {
      // A re-applied migration hits "duplicate column name" because SQLite has
      // no ADD COLUMN IF NOT EXISTS. Any other error is real and must surface.
      if (!/duplicate column name/i.test(String((error as Error)?.message ?? error))) throw error;
    }
  }
  return files;
}
