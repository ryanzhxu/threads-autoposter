import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { env } from "../config/env.js";

interface DatabaseStatement {
  all(...parameters: unknown[]): unknown[];
  get(...parameters: unknown[]): unknown;
  run(...parameters: unknown[]): unknown;
}

export interface DatabaseClient {
  exec(statement: string): void;
  prepare(statement: string): DatabaseStatement;
}

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (filename: string) => DatabaseClient;
};

export function createDatabase(filename: string): DatabaseClient {
  if (filename !== ":memory:") {
    const dataDir = path.dirname(filename);
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const database = new DatabaseSync(filename);
  database.exec("PRAGMA journal_mode = WAL;");
  database.exec("PRAGMA foreign_keys = ON;");
  return database;
}

export const db = createDatabase(env.dbPathAbsolute);
