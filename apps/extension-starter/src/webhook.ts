import { createHmac, timingSafeEqual } from "node:crypto";

// Verifies a Margaya workspace webhook delivery. Margaya signs
// "<X-Margaya-Timestamp>.<raw body>" with HMAC-SHA256 and sends
// X-Margaya-Signature-256: v1=<hex>, with a second v1= entry while a rotated
// secret is still valid.

/** How far the timestamp may be from this machine's clock. */
export const DEFAULT_TOLERANCE_SECONDS = 5 * 60;

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing" | "stale" | "mismatch" };

export function signDelivery(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
}

export function verifyDelivery(input: {
  secret: string;
  /** X-Margaya-Timestamp: Unix seconds. */
  timestamp: string | undefined;
  /** X-Margaya-Signature-256. */
  signature: string | undefined;
  /** The body exactly as received, before any JSON parsing. */
  rawBody: string;
  now?: Date;
  toleranceSeconds?: number;
}): VerifyResult {
  if (!input.timestamp || !input.signature) {
    return { ok: false, reason: "missing" };
  }
  const sent = Number(input.timestamp);
  const now = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const tolerance = input.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (!Number.isInteger(sent) || Math.abs(now - sent) > tolerance) {
    return { ok: false, reason: "stale" };
  }
  const expected = Buffer.from(
    signDelivery(input.secret, input.timestamp, input.rawBody),
  );
  const matches = input.signature.split(",").some((entry) => {
    const given = Buffer.from(entry.trim().replace(/^v1=/, ""));
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return matches ? { ok: true } : { ok: false, reason: "mismatch" };
}

/** Delivery ids already handled; Margaya retries, so the same id can return. */
export function createDeliveryLog(limit = 10_000) {
  const seen = new Set<string>();
  return {
    /** True the first time an id is seen. */
    firstTime(id: string): boolean {
      if (seen.has(id)) return false;
      seen.add(id);
      if (seen.size > limit) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
      return true;
    },
  };
}
