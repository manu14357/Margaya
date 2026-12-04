import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { resolveAuthSecret } from "../utils/auth-secret";

// The secrets of shared devices. Each is 256 random bits, so a fast hash is
// enough to store it: there is nothing to brute-force. The prefixes tell
// them apart from every other credential the server issues.

/** The credential an enrolled device keeps in an HTTP-only cookie. */
export const DEVICE_SECRET_PREFIX = "mgyd_";
/** The one-time code in a device's setup link. */
export const SETUP_CODE_PREFIX = "mgydl_";
/**
 * The token of a person's session opened on a shared device. Better Auth's
 * own tokens are letters and digits only, so the underscore can never
 * appear in one: the prefix alone tells a device session apart.
 */
export const DEVICE_SESSION_TOKEN_PREFIX = "mgys_";
/** A LIKE pattern for those tokens (the underscore escaped). */
export const DEVICE_SESSION_TOKEN_LIKE = String.raw`mgys\_%`;

const SECRET_PATTERN = /^mgyd_[A-Za-z0-9_-]{43}$/;
const SETUP_CODE_PATTERN = /^mgydl_[A-Za-z0-9_-]{43}$/;

function random(prefix: string): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export const newDeviceSecret = () => random(DEVICE_SECRET_PREFIX);
export const newSetupCode = () => random(SETUP_CODE_PREFIX);
export const newDeviceSessionToken = () => random(DEVICE_SESSION_TOKEN_PREFIX);

export function hashSecret(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function isDeviceSecretShape(value: string | null | undefined) {
  return typeof value === "string" && SECRET_PATTERN.test(value);
}

export function isSetupCodeShape(value: string | null | undefined) {
  return typeof value === "string" && SETUP_CODE_PATTERN.test(value);
}

export function isDeviceSessionToken(
  token: string | null | undefined,
): boolean {
  return (
    typeof token === "string" && token.startsWith(DEVICE_SESSION_TOKEN_PREFIX)
  );
}

/** Constant-time equality of two hex digests. */
export function sameDigest(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export const BADGE_CODE_MAX_LENGTH = 128;

/** A scanned badge: scanners add line breaks and spaces around the code. */
export function normalizeBadgeCode(raw: string): string {
  return raw.trim();
}

/**
 * The stored form of a badge code: keyed with the server's secret, so a copy
 * of the table can't be matched against printed badges.
 */
export function hashBadgeCode(code: string): string {
  return createHmac("sha256", resolveAuthSecret())
    .update(`margaya-badge:${normalizeBadgeCode(code)}`)
    .digest("hex");
}
