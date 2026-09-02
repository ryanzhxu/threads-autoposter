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

  it("holding two bound statements from the same prepared statement keeps their bindings independent", async () => {
    const db = createTestD1();
    // No unique constraint on n: a bind() that mutates and returns the same
    // shared instance would make both `a` and `b` carry whichever value was
    // bound last, so both inserts would silently write that same value
    // instead of throwing.
    db.exec("CREATE TABLE t (n INTEGER NOT NULL)");
    const insert = db.prepare("INSERT INTO t (n) VALUES (?)");

    // Both binds happen before either statement runs, so a shared mutable
    // bind() has no chance to "settle" between bind and run.
    const a = insert.bind(1);
    const b = insert.bind(2);
    await a.run();
    await b.run();

    const all = await db.prepare("SELECT n FROM t ORDER BY n").all<{ n: number }>();
    expect(all.results.map((r) => r.n)).toEqual([1, 2]);
  });

  it("applies every statement in a batch", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)");
    const insert = db.prepare("INSERT INTO t (id) VALUES (?)");

    await db.batch([insert.bind("a"), insert.bind("b"), insert.bind("c")]);

    const all = await db.prepare("SELECT id FROM t ORDER BY id").all<{ id: string }>();
    expect(all.results.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("rolls back the whole batch when one statement fails", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)");
    const insert = db.prepare("INSERT INTO t (id) VALUES (?)");

    // The second insert violates the primary key, failing the batch.
    await expect(db.batch([insert.bind("a"), insert.bind("a")])).rejects.toThrow();

    const all = await db.prepare("SELECT id FROM t").all<{ id: string }>();
    expect(all.results).toEqual([]);
  });
});
