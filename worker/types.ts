export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  meta?: { changes?: number };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(statement: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

export interface QueueBinding<T = unknown> {
  send(body: T): Promise<unknown>;
}

export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DB: D1Database;
  PUBLISH_QUEUE: QueueBinding<{ jobId: string }>;
  ASSETS: AssetsBinding;
  APP_NAME: string;
  APP_URL: string;
  DEFAULT_TIME_ZONE: string;
  DRY_RUN_MODE?: string;
  /** Gates the dashboard and every mutating route. Unset = locked. */
  ADMIN_KEY?: string;
  THREADS_APP_ID?: string;
  THREADS_APP_SECRET?: string;
  THREADS_REDIRECT_URI?: string;
  THREADS_SCOPES: string;
  THREADS_API_BASE_URL: string;
  THREADS_AUTH_BASE_URL: string;
  MEDIA_BASE_URL?: string;
  STATS_KEY?: string;
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_API_BASE_URL?: string;
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_MODEL?: string;
  RESEND_API_KEY?: string;
}

export interface ScheduledController {
  scheduledTime: number;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface QueueMessage<T> {
  body: T;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface MessageBatch<T> {
  messages: QueueMessage<T>[];
}
