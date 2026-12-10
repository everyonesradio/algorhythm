import { describe, expect, it } from "vitest";

import {
  handleProblem,
  normalizeHandle,
} from "@/server/services/accounts/handle";

describe("handles", () => {
  it("normalizes what people type", () => {
    expect(normalizeHandle("  @Crate_Digger ")).toBe("crate_digger");
  });

  it("accepts letters, numbers, dots and underscores", () => {
    for (const h of ["abc", "dj.koolherc", "crate_digger99", "a1b"]) {
      expect(handleProblem(h)).toBeNull();
    }
  });

  it("refuses handles that don't fit the URL", () => {
    for (const h of [
      "ab", // too short
      "a".repeat(31), // too long
      "_abc", // starts with a symbol
      "abc.", // ends with a symbol
      "a..b", // doubled symbol
      "a-b", // hyphen
      "ab c",
      "émile",
    ]) {
      expect(handleProblem(h)).toBe("invalid");
    }
  });

  it("keeps app routes for the app", () => {
    expect(handleProblem("library")).toBe("reserved");
    expect(handleProblem("api")).toBe("reserved");
  });
});
