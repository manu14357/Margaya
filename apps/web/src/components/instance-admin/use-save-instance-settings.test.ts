import { describe, expect, it } from "vitest";
import { refusalText } from "./use-save-instance-settings";

describe("refusalText", () => {
  const refused = "Invalid value for smtp.port: must be at most 65535";

  it("drops the key of the one setting that was saved", () => {
    expect(refusalText(refused, 1)).toBe("Must be at most 65535");
  });

  it("keeps the key when several were saved, and any other message", () => {
    expect(refusalText(refused, 2)).toBe(refused);
    expect(refusalText("Keep at least one way to sign in", 1)).toBe(
      "Keep at least one way to sign in",
    );
  });
});
