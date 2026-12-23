import { describe, expect, it } from "vitest";
import {
  createMachineKey,
  hashMachineKey,
  presentedKeyHash,
} from "../../../apps/api/src/machine-signal/key";

describe("machine keys", () => {
  it("are long, random and never stored", () => {
    const one = createMachineKey();
    const two = createMachineKey();
    expect(one.key).toMatch(/^mgm_[A-Za-z0-9_-]{43}$/);
    expect(one.key).not.toBe(two.key);
    expect(one.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(one.keyHash).toBe(hashMachineKey(one.key));
    expect(one.key.startsWith(one.keyPrefix)).toBe(true);
    expect(one.keyPrefix).toHaveLength(8);
    expect(Object.keys(one).sort()).toEqual(["key", "keyHash", "keyPrefix"]);
  });

  it("reads a bearer header, whatever its case and spacing", () => {
    const { key, keyHash } = createMachineKey();
    expect(presentedKeyHash(`Bearer ${key}`)).toBe(keyHash);
    expect(presentedKeyHash(`bearer   ${key} `)).toBe(keyHash);
  });

  it("hashes everything else too, so a wrong key takes the same steps", () => {
    const { key, keyHash } = createMachineKey();
    const nothing = hashMachineKey("");
    for (const header of [
      undefined,
      "",
      "Bearer",
      "Bearer ",
      key,
      `Basic ${key}`,
      `Bearer ${key} ${key}`,
      `Bearer ${"x".repeat(100_000)} y`,
    ]) {
      const hash = presentedKeyHash(header);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(hash).not.toBe(keyHash);
    }
    expect(presentedKeyHash(undefined)).toBe(nothing);
    expect(presentedKeyHash(`Basic ${key}`)).toBe(nothing);
  });
});
