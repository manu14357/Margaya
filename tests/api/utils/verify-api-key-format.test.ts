import { describe, expect, it, vi } from "vitest";

const select = vi.fn(() => {
  throw new Error("the database was asked");
});

vi.mock("../../../apps/api/src/database", () => ({
  default: { select: () => select() },
  schema: {},
}));

import { generateApiKey } from "../../../apps/api/src/api-key/format";
import { verifyApiKey } from "../../../apps/api/src/utils/verify-api-key";

describe("verifyApiKey and the key format", () => {
  it("answers null for a key with a wrong checksum without a lookup", async () => {
    const key = generateApiKey();
    const wrong = `${key.slice(0, -1)}${key.at(-1) === "0" ? "1" : "0"}`;

    expect(await verifyApiKey(wrong)).toBeNull();
    expect(await verifyApiKey(key.slice(0, 30))).toBeNull();
    expect(await verifyApiKey("mgy_")).toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  it("looks up a well-formed key and a key from before the format", async () => {
    await expect(verifyApiKey(generateApiKey())).rejects.toThrow(
      "the database was asked",
    );
    await expect(verifyApiKey("a".repeat(64))).rejects.toThrow(
      "the database was asked",
    );
    expect(select).toHaveBeenCalledTimes(2);
  });
});
