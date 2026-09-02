import { describe, expect, it } from "vitest";
import { createTestD1 } from "./d1.js";

describe("test D1 adapter", () => {
  it("round-trips a bound insert and select", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)");

    await db.prepare("INSERT INTO t (id, n) VALUES (?, ?)").bind("a", 1).run();
    const row = await db.prepare("SELECT n FROM t WHERE id = ?").bind("a").first<{ n: number }>();

    expect(row).toEqual({ n: 1 });
  });

  it("returns null from first() when nothing matches", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)");
    expect(await db.prepare("SELECT id FROM t WHERE id = ?").bind("missing").first()).toBeNull();
  });

  it("reports changes from run()", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)");
    await db.prepare("INSERT INTO t (id) VALUES (?)").bind("a").run();
    const result = await db.prepare("DELETE FROM t WHERE id = ?").bind("a").run();
    expect(result.meta?.changes).toBe(1);
  });

  it("rebinding a statement does not leak values between calls", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)");
    const insert = db.prepare("INSERT INTO t (id) VALUES (?)");
    await insert.bind("a").run();
    await insert.bind("b").run();
    const all = await db.prepare("SELECT id FROM t ORDER BY id").all<{ id: string }>();
    expect(all.results.map((r) => r.id)).toEqual(["a", "b"]);
  });
});
