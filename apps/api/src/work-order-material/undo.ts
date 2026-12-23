import { HTTPException } from "hono/http-exception";
import db from "../database";
import type { DocumentRow, LineRow } from "../inventory-document/lines";
import { type DocumentRef, voidDocument } from "../inventory-document/post";
import { findDocument } from "../inventory-document/store";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";

// Undoing one's own material issue. A person who issued material to
// a work order may take that issue back for an hour, without stock:adjust:
// a wrong quantity or lot is caught at once, and nobody waits for a manager.
// After the hour, someone else's issue, a return or a backflush is a void
// like any other and needs stock:adjust. The undo is the normal void, so the
// stock, the lots, the order's counters, its costs and the item's average
// all come back the same way.

export const UNDO_WINDOW_MS = 60 * 60 * 1000;

export const UNDO_REFUSED =
  "Only your own issue can be undone, within an hour of issuing it. After that, someone who may adjust stock voids it.";

type Undoable = Pick<
  DocumentRow,
  "kind" | "status" | "reference" | "postedBy" | "postedAt"
>;

/**
 * Until when `userId` may undo this document of a work order, or null. Only
 * an issue they posted by hand: a backflush names the receipt it belongs to
 * in `reference`, and a return moves stock the other way.
 */
export function undoDeadline(
  document: Undoable,
  lines: readonly Pick<LineRow, "direction">[],
  userId: string,
  now: Date = new Date(),
): Date | null {
  if (document.kind !== "issue" || document.status !== "posted") return null;
  if (document.reference !== null || document.postedBy !== userId) return null;
  if (!document.postedAt) return null;
  if (lines.length === 0 || lines.some((line) => line.direction !== "out")) {
    return null;
  }
  const until = new Date(document.postedAt.getTime() + UNDO_WINDOW_MS);
  return until.getTime() > now.getTime() ? until : null;
}

/** Takes back the caller's own issue of `orderId`, through the normal void. */
export async function undoOwnIssue(input: {
  workspaceId: string;
  orderId: string;
  documentId: string;
  userId: string;
  reason?: string | null;
  idempotencyKey?: string | null;
}): Promise<DocumentRef> {
  const { workspaceId, orderId, documentId, userId } = input;
  const found = await findDocument(db, workspaceId, documentId);
  if (
    !found ||
    found.sourceType !== WORK_ORDER_RECORD_TYPE ||
    found.sourceId !== orderId
  ) {
    throw new HTTPException(404, { message: "No such issue on this order" });
  }
  return voidDocument({
    workspaceId,
    userId,
    documentId,
    idempotencyKey: input.idempotencyKey,
    reason: input.reason?.trim() || "Undone by the person who issued it",
    // Checked again under the document's lock: the hour is measured there.
    allow: (document, lines) => {
      // Pressed twice: the void itself answers that it is already undone.
      if (document.status === "voided" && document.voidedBy === userId) return;
      if (!undoDeadline(document, lines, userId)) {
        throw new HTTPException(403, { message: UNDO_REFUSED });
      }
    },
  });
}
