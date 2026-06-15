import dotenv from "dotenv";
import path from "node:path";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  PORT: z.coerce.number().int().positive().default(8080),
  HOST: z.string().default("127.0.0.1"),
  APP_NAME: z.string().default("Threads Autoposter"),
  APP_URL: z.string().url().default("http://127.0.0.1:8080"),
  SESSION_SECRET: z.string().default("replace-me"),
  DB_PATH: z.string().default("./data/app.sqlite"),
  POLL_INTERVAL_MS: z.coerce.number().int().positive().default(20_000),
  DEFAULT_TIME_ZONE: z.string().default("America/Vancouver"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
  GEMINI_API_BASE_URL: z.string().url().default("https://generativelanguage.googleapis.com/v1beta"),
  THREADS_APP_ID: z.string().optional(),
  THREADS_APP_SECRET: z.string().optional(),
  THREADS_REDIRECT_URI: z.string().url().optional(),
  THREADS_SCOPES: z.string().default("threads_basic,threads_content_publish,threads_manage_replies"),
  THREADS_API_BASE_URL: z.string().url().default("https://graph.threads.net"),
  THREADS_AUTH_BASE_URL: z.string().url().default("https://threads.net/oauth/authorize")
});

const parsed = envSchema.parse(process.env);

export const env = {
  ...parsed,
  appUrl: new URL(parsed.APP_URL),
  dbPathAbsolute: path.resolve(process.cwd(), parsed.DB_PATH),
  hasGeminiConfig: Boolean(parsed.GEMINI_API_KEY),
  hasThreadsAppConfig: Boolean(
    parsed.THREADS_APP_ID && parsed.THREADS_APP_SECRET && parsed.THREADS_REDIRECT_URI
  ),
  isDebugLoggingEnabled: parsed.LOG_LEVEL === "debug",
  isAppUrlHttps: parsed.APP_URL.startsWith("https://")
};
