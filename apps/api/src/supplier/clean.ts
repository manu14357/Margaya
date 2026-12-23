import { HTTPException } from "hono/http-exception";
import { isKnownCurrency } from "../costing/money";
import {
  CodedError,
  type ImportCode,
  type ImportValues,
} from "../record-import/problems";

// Input cleaning shared by the supplier routes, the CSV import and the
// company profile.

/** A 400; with a code where an import can meet it too. */
export function bad(
  message: string,
  code?: ImportCode,
  values?: ImportValues,
): never {
  if (code) throw new CodedError(code, values, message);
  throw new HTTPException(400, { message });
}

const tooLong = (field: string, max: number) =>
  bad(`${field}: at most ${max} characters`, "too_long", { max });

/** One line of text: inner whitespace collapsed, empty is null. */
export function cleanLine(
  raw: string | null | undefined,
  field: string,
  max: number,
): string | null {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.length > max) tooLong(field, max);
  return text;
}

/** Free text: line breaks kept, empty is null. */
export function cleanNotes(
  raw: string | null | undefined,
  field: string,
  max: number,
): string | null {
  const text = (raw ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return null;
  if (text.length > max) tooLong(field, max);
  return text;
}

export function requiredLine(
  raw: string | null | undefined,
  field: string,
  max: number,
): string {
  const text = cleanLine(raw, field, max);
  if (!text) bad(`${field}: required`, "required");
  return text;
}

const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

/** An address an order can be sent to; no display names or lists. */
export function cleanEmail(
  raw: string | null | undefined,
  field: string,
): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  if (text.length > 254 || !EMAIL.test(text)) {
    bad(`${field}: not an email address`, "not_email");
  }
  return text;
}

/** An http(s) address; "example.com" gets https:// in front. */
export function cleanWebsite(
  raw: string | null | undefined,
  field: string,
): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text)
    ? text
    : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return bad(`${field}: not a web address`, "not_url");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname.includes(".") ||
    url.username ||
    url.password ||
    withScheme.length > 500
  ) {
    bad(`${field}: not a web address`, "not_url");
  }
  return withScheme;
}

export function cleanCurrency(raw: string, field = "currency"): string {
  const code = raw.trim().toUpperCase();
  if (!isKnownCurrency(code)) {
    bad(`${field}: not a currency code`, "not_currency");
  }
  return code;
}

type PgError = { code?: string; constraint?: string; constraint_name?: string };

function pgError(error: unknown): PgError {
  const own = error as PgError & { cause?: PgError };
  return own?.code ? own : (own?.cause ?? {});
}

export function isUniqueViolation(error: unknown, constraint?: string) {
  const { code, constraint: name, constraint_name } = pgError(error);
  return (
    code === "23505" &&
    (!constraint || (name ?? constraint_name) === constraint)
  );
}

export function isForeignKeyViolation(error: unknown) {
  return pgError(error).code === "23503";
}
