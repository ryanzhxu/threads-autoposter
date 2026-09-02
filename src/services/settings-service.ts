import { randomUUID } from "node:crypto";
import { db, type DatabaseClient } from "../db/database.js";
import type { AppSettings, Connection } from "../types/domain.js";

const DEFAULT_SETTINGS: AppSettings = {
  brandName: "Your Brand",
  brandVoice: "Insightful, concise, and useful.",
  defaultAudience: "Founders, operators, and curious builders",
  defaultTone: "Warm and sharp",
  websiteUrl: "https://example.com",
  callToAction: "Invite readers to reply or visit the site for the deeper take.",
  signature: "",
  postingGoals: "Grow authority, start conversations, and drive qualified clicks.",
  dryRunMode: true
};

function upsertSetting(database: DatabaseClient, key: string, value: string): void {
  database.prepare(
    `
      INSERT INTO app_settings (key, value, updated_at)
      VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `
  ).run(key, value);
}

function mapConnection(row: Record<string, unknown> | undefined): Connection | null {
  if (!row) {
    return null;
  }

  return {
    id: String(row.id),
    provider: String(row.provider),
    accountId: String(row.account_id),
    accountName: String(row.account_name),
    accessToken: String(row.access_token),
    refreshToken: String(row.refresh_token),
    tokenExpiresAt: row.token_expires_at ? String(row.token_expires_at) : null,
    scopes: String(row.scopes),
    metadataJson: String(row.metadata_json),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export class SettingsService {
  constructor(private readonly database: DatabaseClient = db) {}

  getSettings(): AppSettings {
    const rows = this.database.prepare("SELECT key, value FROM app_settings").all() as Array<{ key: string; value: string }>;
    const settings = { ...DEFAULT_SETTINGS };

    for (const row of rows) {
      if (!(row.key in settings)) {
        continue;
      }

      if (row.key === "dryRunMode") {
        settings.dryRunMode = row.value === "true";
        continue;
      }

      switch (row.key) {
        case "brandName":
          settings.brandName = row.value;
          break;
        case "brandVoice":
          settings.brandVoice = row.value;
          break;
        case "defaultAudience":
          settings.defaultAudience = row.value;
          break;
        case "defaultTone":
          settings.defaultTone = row.value;
          break;
        case "websiteUrl":
          settings.websiteUrl = row.value;
          break;
        case "callToAction":
          settings.callToAction = row.value;
          break;
        case "signature":
          settings.signature = row.value;
          break;
        case "postingGoals":
          settings.postingGoals = row.value;
          break;
        default:
          break;
      }
    }

    return settings;
  }

  saveSettings(input: AppSettings): void {
    upsertSetting(this.database, "brandName", input.brandName);
    upsertSetting(this.database, "brandVoice", input.brandVoice);
    upsertSetting(this.database, "defaultAudience", input.defaultAudience);
    upsertSetting(this.database, "defaultTone", input.defaultTone);
    upsertSetting(this.database, "websiteUrl", input.websiteUrl);
    upsertSetting(this.database, "callToAction", input.callToAction);
    upsertSetting(this.database, "signature", input.signature);
    upsertSetting(this.database, "postingGoals", input.postingGoals);
    upsertSetting(this.database, "dryRunMode", input.dryRunMode ? "true" : "false");
  }

  getThreadsConnection(): Connection | null {
    const row = this.database
      .prepare("SELECT * FROM connections WHERE provider = ? ORDER BY updated_at DESC LIMIT 1")
      .get("threads") as Record<string, unknown> | undefined;
    return mapConnection(row);
  }

  clearThreadsConnection(): void {
    this.database.prepare("DELETE FROM connections WHERE provider = ?").run("threads");
  }

  saveThreadsConnection(input: {
    accountId: string;
    accountName: string;
    accessToken: string;
    refreshToken?: string;
    tokenExpiresAt?: string | null;
    scopes: string;
    metadata?: Record<string, unknown>;
  }): Connection {
    const existing = this.getThreadsConnection();
    const id = existing?.id ?? randomUUID();
    const metadataJson = JSON.stringify(input.metadata ?? {});

    this.database.prepare(
      `
        INSERT INTO connections (
          id, provider, account_id, account_name, access_token, refresh_token,
          token_expires_at, scopes, metadata_json, created_at, updated_at
        )
        VALUES (?, 'threads', ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          account_id = excluded.account_id,
          account_name = excluded.account_name,
          access_token = excluded.access_token,
          refresh_token = excluded.refresh_token,
          token_expires_at = excluded.token_expires_at,
          scopes = excluded.scopes,
          metadata_json = excluded.metadata_json,
          updated_at = excluded.updated_at
      `
    ).run(
      id,
      input.accountId,
      input.accountName,
      input.accessToken,
      input.refreshToken ?? "",
      input.tokenExpiresAt ?? null,
      input.scopes,
      metadataJson
    );

    return this.getThreadsConnection() as Connection;
  }
}
