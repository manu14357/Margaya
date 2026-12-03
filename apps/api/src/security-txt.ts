import { Hono } from "hono";
import { DEFAULT_SOURCE_CODE_URL } from "./utils/source-code-url";

// /.well-known/security.txt (RFC 9116): where to report a security problem.
// Every install serves it, signed out, so a researcher who finds an install
// also finds the way to report.

/** GitHub's private vulnerability reporting for the project. */
export const PROJECT_SECURITY_CONTACT = `${DEFAULT_SOURCE_CODE_URL}/security/advisories/new`;
export const PROJECT_SECURITY_POLICY = `${DEFAULT_SOURCE_CODE_URL}/blob/main/SECURITY.md`;

// RFC 9116 asks for less than a year. The date is worked out on each
// request, so it is never in the past on a running install.
const VALID_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

const CONTACT_SCHEMES = new Set(["https:", "mailto:", "tel:"]);

/**
 * The operator's own contacts from MARGAYA_SECURITY_CONTACT: one or more
 * https:, mailto: or tel: addresses, separated by commas, most preferred
 * first. Anything else is dropped. Each is written back from the parsed
 * URL, so a value can never add a line of its own to the file.
 */
export function operatorSecurityContacts(value: string | undefined): string[] {
  const contacts: string[] = [];
  for (const part of (value ?? "").split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const url = new URL(trimmed);
      if (CONTACT_SCHEMES.has(url.protocol)) contacts.push(url.href);
    } catch {
      // Not an address.
    }
  }
  return contacts;
}

/**
 * The file's text. Without operator contacts, reports go to the project and
 * its policy applies. With them, reports go to the operator, and the Policy
 * line is left out: the project's policy is not the operator's promise.
 */
export function securityTxt(now: Date, contactSetting?: string): string {
  const contacts = operatorSecurityContacts(contactSetting);
  const today = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  const expires = new Date(today + VALID_DAYS * DAY_MS)
    .toISOString()
    .replace(".000Z", "Z");
  const lines =
    contacts.length > 0
      ? contacts.map((contact) => `Contact: ${contact}`)
      : [`Contact: ${PROJECT_SECURITY_CONTACT}`];
  lines.push(`Expires: ${expires}`, "Preferred-Languages: en");
  if (contacts.length === 0) lines.push(`Policy: ${PROJECT_SECURITY_POLICY}`);
  return `${lines.join("\n")}\n`;
}

/** At the domain root, next to the other /.well-known routes. */
export function securityTxtRoutes() {
  const wellKnown = new Hono();
  wellKnown.get("/.well-known/security.txt", (c) =>
    c.text(securityTxt(new Date(), process.env.MARGAYA_SECURITY_CONTACT), 200, {
      "Cache-Control": "public, max-age=3600",
    }),
  );
  return wellKnown;
}
