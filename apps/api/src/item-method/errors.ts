import { HTTPException } from "hono/http-exception";

// Expected refusals that the web and MCP need to tell apart carry a JSON
// body with a stable code; the message stays plain English for API callers.

export const METHOD_LOCKED_CODE = "METHOD_LOCKED";
export const BOM_LOOP_CODE = "BOM_LOOP";
export const METHOD_ALREADY_ACTIVE_CODE = "METHOD_ALREADY_ACTIVE";

/** Why a method can't be written, for the web's "why is this locked". */
export type MethodLockReason =
  | "not_draft"
  | "change_frozen"
  | "release_enforced"
  | "change_owned";

export function jsonError(
  status: 403 | 404 | 409 | 422,
  body: { code: string; message: string; [key: string]: unknown },
): HTTPException {
  return new HTTPException(status, {
    message: body.message,
    res: new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  });
}

const LOCK_MESSAGES: Record<MethodLockReason, string> = {
  not_draft:
    "Only a draft method can be changed. Create a new version to change it.",
  change_frozen:
    "This draft belongs to a change request under review or approved, so it is frozen.",
  release_enforced:
    "This item revision is released and release control is enforced. Open a change request to change its method.",
  change_owned:
    "This draft belongs to a change request; it is activated when the change request is released.",
};

export function methodLocked(
  reason: MethodLockReason,
  extra: Record<string, unknown> = {},
): HTTPException {
  return jsonError(409, {
    code: METHOD_LOCKED_CODE,
    reason,
    message: LOCK_MESSAGES[reason],
    ...extra,
  });
}

/** A line that would make an item part of itself, with the loop found. */
export function bomLoop(path: readonly string[]): HTTPException {
  return jsonError(422, {
    code: BOM_LOOP_CODE,
    message: "This line would make the item part of its own bill of materials.",
    path: [...path],
  });
}
