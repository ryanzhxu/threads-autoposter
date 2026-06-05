import { env } from "../config/env.js";

type LogLevel = "debug" | "info" | "warn" | "error";

const rank: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

function shouldLog(level: LogLevel): boolean {
  return rank[level] >= rank[env.LOG_LEVEL];
}

export function log(level: LogLevel, message: string, details?: Record<string, unknown>): void {
  if (!shouldLog(level)) {
    return;
  }

  const payload = details ? ` ${JSON.stringify(details)}` : "";
  const line = `[${level.toUpperCase()}] ${message}${payload}`;
  if (level === "error") {
    console.error(line);
    return;
  }

  if (level === "warn") {
    console.warn(line);
    return;
  }

  console.log(line);
}
