import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/public/styles/app.css", import.meta.url), "utf8");

describe("Theme A tokens", () => {
  it("uses the Theme A palette, not the old warm cream/terracotta one", () => {
    expect(css).toContain("--bg: #ffffff");
    expect(css).toContain("--ink: #101010");
    expect(css).toContain("--accent: #000000");
    expect(css).toContain("--line: #e5e5e5");
    expect(css).not.toContain("#c85c2c");
    expect(css).not.toContain("Iowan Old Style");
  });

  it("uses Helvetica Neue as the body font", () => {
    expect(css).toMatch(/font-family:\s*"Helvetica Neue"/);
  });

  it("gives buttons and nav links a real hover state", () => {
    expect(css).toMatch(/button:hover,\s*\n\.button:hover\s*\{/);
    expect(css).toMatch(/\.nav > a:hover\s*\{/);
  });

  it("gives buttons a real click (active) state, distinct from hover", () => {
    expect(css).toMatch(/button:active,\s*\n\.button:active\s*\{/);
    expect(css).toMatch(/button\.secondary:active,\s*\n\.button\.secondary:active\s*\{/);
    expect(css).toMatch(/button\.danger:active\s*\{/);
  });
});
