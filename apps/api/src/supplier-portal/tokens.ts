import { createHash, randomBytes } from "node:crypto";

// Tokens of the supplier portal: 32 random bytes, sent once, stored only as
// their SHA-256. A database, a backup or a log can't open a session or an
// invite.

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A token of the right form, else null: a wrong one is never looked up. */
export function wellFormed(token: string | null | undefined): string | null {
  return token && TOKEN_PATTERN.test(token) ? token : null;
}

/** The email as a rate-limit key: never the address itself. */
export function emailKey(email: string): string {
  return hashToken(`email:${normalEmail(email)}`).slice(0, 32);
}

export function normalEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function clientUrl(): string {
  return (process.env.MARGAYA_CLIENT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
}

/** The page where an invited contact chooses a password. */
export function inviteUrl(token: string): string {
  // In the fragment: browsers never send it, so no server log holds it.
  return `${clientUrl()}/supplier-portal/accept#${token}`;
}
