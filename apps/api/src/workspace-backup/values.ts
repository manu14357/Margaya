import type { PgColumn } from "drizzle-orm/pg-core";

// How values travel in a backup and come back. The archive stores rows as
// JSON objects keyed by SQL column name. Dates become ISO strings, binary
// columns {"$b64": "..."}. On restore every value is checked against its
// column's type before it reaches the database: an archive is user input.

export type ArchiveRow = Record<string, unknown>;

const BYTES_KEY = "$b64";

/** A database value as JSON. */
export function encodeValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return { [BYTES_KEY]: value.toString("base64") };
  if (value instanceof Uint8Array) {
    return { [BYTES_KEY]: Buffer.from(value).toString("base64") };
  }
  if (typeof value === "bigint") return value.toString();
  return value;
}

export class BadValue extends Error {}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function bad(column: PgColumn): never {
  throw new BadValue(column.name);
}

function asDate(value: unknown, column: PgColumn): Date {
  if (typeof value !== "string") bad(column);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) bad(column);
  return date;
}

function asDateString(value: unknown, column: PgColumn): string {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) bad(column);
  if (Number.isNaN(Date.parse(`${value}T00:00:00Z`))) bad(column);
  return value;
}

function asInteger(value: unknown, column: PgColumn): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) bad(column);
  return value;
}

function asNumber(value: unknown, column: PgColumn): number {
  if (typeof value !== "number" || !Number.isFinite(value)) bad(column);
  return value;
}

function asNumeric(value: unknown, column: PgColumn): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) return value;
  bad(column);
}

function element(sqlType: string, value: unknown, column: PgColumn): unknown {
  if (sqlType.startsWith("text") || sqlType.startsWith("varchar")) {
    if (typeof value !== "string") bad(column);
    return value;
  }
  if (sqlType === "integer" || sqlType === "smallint") {
    return asInteger(value, column);
  }
  if (sqlType === "date") return asDateString(value, column);
  bad(column);
}

/**
 * The archive value as the column takes it, or BadValue. Null is allowed
 * here; whether the column may be empty is the caller's question.
 */
export function decodeValue(column: PgColumn, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  const sqlType = column.getSQLType();
  switch (column.columnType) {
    case "PgText":
    case "PgVarchar":
    case "PgUUID":
      if (typeof value !== "string") bad(column);
      return value;
    case "PgInteger":
    case "PgSmallInt":
    case "PgBigInt53":
    case "PgSerial":
      return asInteger(value, column);
    case "PgDoublePrecision":
    case "PgReal":
      return asNumber(value, column);
    case "PgNumeric":
      return asNumeric(value, column);
    case "PgBoolean":
      if (typeof value !== "boolean") bad(column);
      return value;
    case "PgJsonb":
    case "PgJson":
      return value;
    case "PgTimestamp":
    case "PgDate":
      return asDate(value, column);
    case "PgTimestampString":
      return asDate(value, column).toISOString();
    case "PgDateString":
      return asDateString(value, column);
    case "PgArray": {
      if (!Array.isArray(value)) bad(column);
      const inner = sqlType.replace(/\[\]$/, "");
      return value.map((item) => element(inner, item, column));
    }
    case "PgCustomColumn":
      if (sqlType === "bytea") {
        const encoded = (value as Record<string, unknown>)?.[BYTES_KEY];
        if (typeof encoded !== "string") bad(column);
        return Buffer.from(encoded, "base64");
      }
      bad(column);
      break;
    default:
      bad(column);
  }
}

/** Column types a backup can carry; anything else is a catalog mistake. */
export const SUPPORTED_COLUMN_TYPES = new Set([
  "PgText",
  "PgVarchar",
  "PgUUID",
  "PgInteger",
  "PgSmallInt",
  "PgBigInt53",
  "PgSerial",
  "PgDoublePrecision",
  "PgReal",
  "PgNumeric",
  "PgBoolean",
  "PgJsonb",
  "PgJson",
  "PgTimestamp",
  "PgDate",
  "PgTimestampString",
  "PgDateString",
  "PgArray",
]);

export function isSupportedColumn(column: PgColumn): boolean {
  if (SUPPORTED_COLUMN_TYPES.has(column.columnType)) return true;
  return (
    column.columnType === "PgCustomColumn" && column.getSQLType() === "bytea"
  );
}

// An id inside text: 16 to 40 letters and digits with no letter or digit
// either side. cuid2 ids are 24 characters, account ids 32.
const ID_TOKEN = /(?<![A-Za-z0-9])[A-Za-z0-9]{16,40}(?![A-Za-z0-9])/g;

/**
 * Rewrites ids of the backup inside text (links, mentions, embedded file
 * addresses) to their new ids. Only ids the backup itself holds change: a
 * text can never gain a reference it didn't have.
 */
export function rewriteText(
  text: string,
  ids: ReadonlyMap<string, string>,
): string {
  if (ids.size === 0 || text.length < 16) return text;
  return text.replace(ID_TOKEN, (token) => ids.get(token) ?? token);
}

/** rewriteText through every string of a JSON value. */
export function rewriteJson(
  value: unknown,
  ids: ReadonlyMap<string, string>,
  depth = 0,
): unknown {
  if (typeof value === "string") return rewriteText(value, ids);
  if (depth > 64 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => rewriteJson(item, ids, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[rewriteText(key, ids)] = rewriteJson(item, ids, depth + 1);
  }
  return out;
}

/**
 * rewriteText inside binary state (collaborative documents), only where the
 * new id has the old one's length, so every length the encoding stores
 * stays true. Latin-1 maps each byte to one character and back.
 */
export function rewriteBytes(
  bytes: Buffer,
  ids: ReadonlyMap<string, string>,
): Buffer {
  if (ids.size === 0 || bytes.length < 16) return bytes;
  const text = bytes.toString("latin1");
  let changed = false;
  const next = text.replace(ID_TOKEN, (token) => {
    const replacement = ids.get(token);
    if (!replacement || replacement.length !== token.length) return token;
    changed = true;
    return replacement;
  });
  return changed ? Buffer.from(next, "latin1") : bytes;
}
