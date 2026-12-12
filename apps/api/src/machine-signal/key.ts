import { createHash, randomBytes } from "node:crypto";

// The key of a machine source: 32 random bytes, shown once. Only its SHA-256
// hash is stored, so neither the database nor a log can send a signal. A
// hash without a salt is enough: nobody guesses 256 random bits.

const PREFIX = "mgm_";
/** Longer than any key; more is not worth hashing. */
const MAX_KEY_LENGTH = 128;

export function hashMachineKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function createMachineKey() {
  const key = `${PREFIX}${randomBytes(32).toString("base64url")}`;
  return {
    key,
    keyHash: hashMachineKey(key),
    // Enough to tell keys apart, far too little to guess the rest.
    keyPrefix: key.slice(0, PREFIX.length + 4),
  };
}

/**
 * The hash to look up. A missing or misshapen credential hashes too, and
 * finds nothing: every wrong key takes the same steps.
 */
export function presentedKeyHash(authorization: string | undefined): string {
  const bearer = authorization?.slice(0, MAX_KEY_LENGTH + 16);
  return hashMachineKey(bearer?.match(/^Bearer +(\S+) *$/i)?.[1] ?? "");
}
