import { createHash, randomBytes } from "node:crypto";

// Screen-link tokens are 256 random bits, so a fast hash is enough: there is
// nothing to brute-force. Only the hash is stored; the link is shown once.

const PREFIX = "mgwb_";
const TOKEN_PATTERN = /^mgwb_[A-Za-z0-9_-]{43}$/;
const START_LENGTH = PREFIX.length + 4;

export function generateWallboardToken(): string {
  return `${PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function hashWallboardToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The visible start of a token, to tell links apart in settings. */
export function wallboardTokenStart(token: string): string {
  return token.slice(0, START_LENGTH);
}

/** Cheap shape check before any database lookup. */
export function isWallboardTokenShape(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

/** The web path a screen opens; the app's origin is prepended by the client. */
export function wallboardScreenPath(token: string): string {
  return `/wallboard/${token}`;
}
