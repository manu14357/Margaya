import { describe, expect, it } from "vitest";
import {
  API_KEY_PATTERN,
  API_KEY_PREFIX,
  API_KEY_START_LENGTH,
  apiKeyChecksum,
  apiKeyFormatOptions,
  generateApiKey,
  isMalformedApiKey,
} from "../../../apps/api/src/api-key/format";

// What SECURITY.md and the API keys guide publish for secret scanners. If
// one of these changes, the published pattern has to change with it.
const PUBLISHED_PATTERN = /\bmgy_[0-9A-Za-z]{70}\b/;

describe("generateApiKey", () => {
  it("makes mgy_, 64 random base62 characters and a 6-character checksum", () => {
    const key = generateApiKey();
    expect(key).toHaveLength(74);
    expect(key.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(key).toMatch(API_KEY_PATTERN);
    expect(key).toMatch(PUBLISHED_PATTERN);
    expect(key.slice(-6)).toBe(apiKeyChecksum(key.slice(4, 68)));
    expect(isMalformedApiKey(key)).toBe(false);
  });

  it("never repeats and uses the whole alphabet", () => {
    const keys = Array.from({ length: 200 }, () => generateApiKey());
    expect(new Set(keys).size).toBe(200);
    const seen = new Set(keys.flatMap((key) => [...key.slice(4, 68)]));
    expect(seen.size).toBe(62);
  });

  it("holds at least as much randomness as the 64-letter keys before it", () => {
    const bitsNow = 64 * Math.log2(62);
    const bitsBefore = 64 * Math.log2(52);
    expect(bitsNow).toBeGreaterThan(bitsBefore);
  });

  it("shows the prefix and six characters in the keys list", () => {
    expect(API_KEY_START_LENGTH).toBe(10);
  });
});

describe("apiKeyChecksum", () => {
  it("is the zlib CRC-32 in base62, padded to six characters", () => {
    // Known CRC-32 values, so a scanner written elsewhere agrees:
    // crc32("") = 0, crc32("a") = 3904355907, crc32("123456789") = 3421780262.
    expect(apiKeyChecksum("")).toBe("000000");
    expect(apiKeyChecksum("a")).toBe("4GEHKN");
    expect(apiKeyChecksum("123456789")).toBe("3jZRME");
  });

  it("always has six base62 characters", () => {
    for (let i = 0; i < 200; i += 1) {
      expect(apiKeyChecksum(generateApiKey().slice(4, 68))).toMatch(
        /^[0-9A-Za-z]{6}$/,
      );
    }
  });
});

describe("isMalformedApiKey", () => {
  const key = generateApiKey();

  it("refuses a key whose checksum is wrong", () => {
    const last = key.at(-1) === "0" ? "1" : "0";
    expect(isMalformedApiKey(`${key.slice(0, -1)}${last}`)).toBe(true);
  });

  it("refuses a key with one random character changed", () => {
    const changed = key[10] === "A" ? "B" : "A";
    expect(
      isMalformedApiKey(`${key.slice(0, 10)}${changed}${key.slice(11)}`),
    ).toBe(true);
  });

  it("refuses a key that is cut short, too long or has other characters", () => {
    expect(isMalformedApiKey(key.slice(0, -1))).toBe(true);
    expect(isMalformedApiKey(`${key}0`)).toBe(true);
    expect(isMalformedApiKey(`${key.slice(0, 20)}-${key.slice(21)}`)).toBe(
      true,
    );
    expect(isMalformedApiKey("mgy_")).toBe(true);
    expect(isMalformedApiKey(`${key}\n`)).toBe(true);
  });

  it("does not judge credentials without the prefix", () => {
    // A key made before the format: 64 letters.
    expect(isMalformedApiKey("a".repeat(32) + "B".repeat(32))).toBe(false);
    // The internal keys of agent runs and Slack actions.
    expect(isMalformedApiKey("mgagent_abc")).toBe(false);
    expect(isMalformedApiKey("mgslack_abc")).toBe(false);
    // A session token.
    expect(isMalformedApiKey("0a1b2c.signature")).toBe(false);
    expect(isMalformedApiKey("")).toBe(false);
    // The prefix is case-sensitive.
    expect(isMalformedApiKey("MGY_abc")).toBe(false);
  });
});

describe("apiKeyFormatOptions", () => {
  it("makes mgy_ keys whatever prefix the plugin passes", async () => {
    expect(apiKeyFormatOptions.defaultPrefix).toBe("mgy_");
    expect(await apiKeyFormatOptions.customKeyGenerator()).toMatch(
      API_KEY_PATTERN,
    );
    expect(apiKeyFormatOptions.startingCharactersConfig.charactersLength).toBe(
      10,
    );
  });

  it("refuses any prefix a caller sends", () => {
    expect(apiKeyFormatOptions.maximumPrefixLength).toBe(0);
  });

  it("validates presented keys the way isMalformedApiKey does", async () => {
    const key = generateApiKey();
    const validate = apiKeyFormatOptions.customAPIKeyValidator;
    expect(await validate({ key })).toBe(true);
    expect(await validate({ key: key.slice(0, -1) })).toBe(false);
    expect(await validate({ key: "a".repeat(64) })).toBe(true);
  });
});
