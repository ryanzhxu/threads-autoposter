import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { env } from "../config/env.js";

const dataDir = path.dirname(env.dbPathAbsolute);
fs.mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(env.dbPathAbsolute);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
