import { useCallback, useMemo, useRef } from "react";
import { HttpError } from "@/lib/http-error";

export type AlreadyCounted = {
  countedQuantity: string | null;
  countedBy: { id: string; name: string } | null;
  countedAt: string | null;
};

function body(error: unknown): Record<string, unknown> | null {
  if (!(error instanceof HttpError)) return null;
  try {
    const parsed: unknown = JSON.parse(error.message);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Someone counted this place before: the result so far, or null. */
export function readAlreadyCounted(error: unknown): AlreadyCounted | null {
  const answer = body(error);
  if (answer?.code !== "ALREADY_COUNTED") return null;
  const by = answer.countedBy as AlreadyCounted["countedBy"] | undefined;
  return {
    countedQuantity:
      typeof answer.countedQuantity === "string"
        ? answer.countedQuantity
        : null,
    countedBy: by && typeof by.name === "string" ? by : null,
    countedAt: typeof answer.countedAt === "string" ? answer.countedAt : null,
  };
}

/** The number is not a batch or serial number of the item, or null. */
export function readUnknownLot(error: unknown): string | null {
  const answer = body(error);
  return answer?.code === "LOT_UNKNOWN" && typeof answer.lotNumber === "string"
    ? answer.lotNumber
    : null;
}

/** The server's sentence for an expected refusal, else `fallback`. */
export function inventoryErrorText(error: unknown, fallback: string): string {
  if (!(error instanceof HttpError) || error.status >= 500) return fallback;
  const answer = body(error);
  if (!answer) return error.message || fallback;
  return typeof answer.message === "string" ? answer.message : fallback;
}

/**
 * One key for a submission until the server has answered it. When the answer
 * is lost on bad wifi the write may have gone through, so sending the same
 * thing again has to carry the same key; anything else gets a new one.
 */
export function useSubmissionKey() {
  const open = useRef<{ key: string; content: string } | null>(null);
  const keyFor = useCallback((content: string) => {
    if (open.current?.content !== content) {
      open.current = { key: submissionKey(), content };
    }
    return open.current.key;
  }, []);
  /** Call with the error, or with nothing after a success. */
  const settle = useCallback((error?: unknown) => {
    const unanswered =
      error !== undefined &&
      !(error instanceof HttpError && error.status < 500);
    if (!unanswered) open.current = null;
  }, []);
  return useMemo(() => ({ keyFor, settle }), [keyFor, settle]);
}

/** A new key per submission, so a repeated send writes once. */
export function submissionKey(): string {
  // randomUUID needs HTTPS; a plant server on plain HTTP has none.
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
