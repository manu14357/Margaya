import { randomInt } from "node:crypto";
import { crc32 } from "node:zlib";

// The shape of a Margaya API key, so a leaked one can be recognised:
//
//   mgy_ + 64 random characters + 6 checksum characters
//
// Every character after the prefix is base62 (0-9, A-Z, a-z). The checksum
// is the CRC-32 (the zlib one) of the 64 random characters, written in
// base62 and padded with "0" on the left to 6 characters. A secret scanner
// can match the pattern and then check the last six characters offline, with
// no request to any Margaya install.
//
// Keys made before this format (64 letters, no prefix) keep working: only a
// key that starts with mgy_ is held to the shape. The short-lived internal
// keys of agent runs and Slack actions keep their own prefixes (mgagent_,
// mgslack_); they never leave the API process, so nothing can leak them.

export const API_KEY_PREFIX = "mgy_";
/** What the keys list shows of a key: the prefix and 6 characters. */
export const API_KEY_START_LENGTH = API_KEY_PREFIX.length + 6;

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const RANDOM_LENGTH = 64;
const CHECKSUM_LENGTH = 6;

/** A whole key and nothing else. Documented in SECURITY.md for scanners. */
export const API_KEY_PATTERN = /^mgy_[0-9A-Za-z]{70}$/;

/** The 6 checksum characters for a key's 64 random characters. */
export function apiKeyChecksum(random: string): string {
  let rest = crc32(random);
  let out = "";
  while (rest > 0) {
    out = BASE62[rest % 62] + out;
    rest = Math.floor(rest / 62);
  }
  return out.padStart(CHECKSUM_LENGTH, "0");
}

/**
 * A new key. The random part holds about 381 bits (64 base62 characters);
 * randomInt draws each without modulo bias.
 */
export function generateApiKey(): string {
  let random = "";
  for (let i = 0; i < RANDOM_LENGTH; i += 1) random += BASE62[randomInt(62)];
  return `${API_KEY_PREFIX}${random}${apiKeyChecksum(random)}`;
}

/**
 * Whether a presented credential claims to be a Margaya API key and cannot
 * be one: it starts with mgy_ but has the wrong shape or checksum. Such a
 * key is refused without a database lookup. Anything without the prefix
 * (an older key, a session token) is not judged here.
 */
export function isMalformedApiKey(key: string): boolean {
  if (!key.startsWith(API_KEY_PREFIX)) return false;
  if (!API_KEY_PATTERN.test(key)) return true;
  const random = key.slice(
    API_KEY_PREFIX.length,
    API_KEY_PREFIX.length + RANDOM_LENGTH,
  );
  return key.slice(-CHECKSUM_LENGTH) !== apiKeyChecksum(random);
}

/**
 * The API key plugin's share of the format, spread into its options.
 * Callers can't choose a prefix (a maximum length of 0 refuses any): every
 * key made through the plugin is mgy_, and the stored prefix says so.
 */
export const apiKeyFormatOptions = {
  defaultPrefix: API_KEY_PREFIX,
  maximumPrefixLength: 0,
  customKeyGenerator: async () => generateApiKey(),
  customAPIKeyValidator: async ({ key }: { key: string }) =>
    !isMalformedApiKey(key),
  startingCharactersConfig: { charactersLength: API_KEY_START_LENGTH },
};
