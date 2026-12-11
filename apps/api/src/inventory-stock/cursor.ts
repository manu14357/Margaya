import { HTTPException } from "hono/http-exception";

// Keyset page cursors: the last row's sort keys, as text.

export function encodeCursor(keys: readonly string[]): string {
  return Buffer.from(JSON.stringify(keys)).toString("base64url");
}

export function decodeCursor(raw: string, length: number): string[] {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    );
    if (
      Array.isArray(value) &&
      value.length === length &&
      value.every((key) => typeof key === "string")
    ) {
      return value;
    }
  } catch {
    // fall through
  }
  throw new HTTPException(400, { message: "cursor: invalid" });
}

export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}
