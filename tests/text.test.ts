import { describe, expect, it } from "vitest";
import { normalizeHashtags, splitThreadSegments } from "../src/lib/text.js";

describe("splitThreadSegments", () => {
  it("keeps every segment within the thread limit", () => {
    const body = Array.from({ length: 20 }, (_, index) => `Paragraph ${index + 1}: ${"growth ".repeat(18)}`).join(
      "\n\n"
    );

    const segments = splitThreadSegments(body, "#threads #growth");

    expect(segments.length).toBeGreaterThan(1);
    expect(segments.every((segment) => segment.length <= 500)).toBe(true);
  });

  it("normalizes hashtags", () => {
    expect(normalizeHashtags("threads growth #ai")).toBe("#threads #growth #ai");
  });
});
