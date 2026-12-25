import { describe, expect, it } from "vitest";
import { updateSequenceBody } from "../../../apps/api/src/numbering/schema";

describe("updateSequenceBody", () => {
  // The counter only moves up: one past what the database counts would stop
  // the module from making records.
  it("takes a next number of at most 12 digits", () => {
    expect(
      updateSequenceBody.safeParse({ next: 999_999_999_999 }).success,
    ).toBe(true);
    expect(
      updateSequenceBody.safeParse({ next: 1_000_000_000_000 }).success,
    ).toBe(false);
    expect(updateSequenceBody.safeParse({ next: 0 }).success).toBe(false);
  });
});
