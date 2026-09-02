import { describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./helpers/migrations.js";

describe("migrations", () => {
  it("applies every migration in order without error", () => {
    const db = createTestD1();
    const files = applyAllMigrations(db);
    expect(files[0]).toBe("0001_initial.sql");
    expect(files.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps the nine live Quirky drafts addressable by their orbit-handoff prefix", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM drafts WHERE generation_detail LIKE 'orbit-handoff%'")
      .first<{ n: number }>();

    // 0002 seeds 9 English plus 9 HK Cantonese drafts under that prefix.
    expect(row?.n).toBe(18);
  });

  it("leaves every seeded draft publishable, meaning it still has a body", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const row = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' AND (body IS NULL OR body = '')"
      )
      .first<{ n: number }>();

    expect(row?.n).toBe(0);
  });
});
