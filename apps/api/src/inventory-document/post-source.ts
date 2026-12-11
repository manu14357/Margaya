import type { InventorySourceType } from "../database/schema";
import type { PostingContext, PostingProblem } from "../utils/posting";
import { createAndPostForSource } from "./post";

// The contract of records that ship or receive through Inventory (purchase
// orders today). Such a record keeps no receipt or shipment of its own: it
// calls `postSourceDocument` inside its own safe posting, with its own row
// and lines already locked, and registers what a void or a correction of
// one of those documents gives back.
//
// Lock order, so two postings never deadlock: the source record, then stock
// balances. A void therefore runs the source's `onReversed` before it
// touches stock.

export type SourceDocumentLine = {
  /** Null for a service or a typed-in line: the quantity is only recorded. */
  itemId: string | null;
  description?: string | null;
  /** In the item's own unit. */
  quantity: string;
  /** Left out or null: the item's usual bin at the site. */
  binId?: string | null;
  sourceLineId: string;
  note?: string | null;
  /**
   * Shipments: what the source line asks for and what was posted on it
   * before. With it the workspace's over-shipment rule runs here.
   */
  limit?: { ordered: string; alreadyPosted: string };
};

export type PostSourceDocumentInput = {
  workspaceId: string;
  userId: string;
  kind: "receipt" | "shipment";
  siteId: string;
  /** YYYY-MM-DD. */
  postingDate: string;
  source: { type: InventorySourceType; id: string };
  partnerName?: string | null;
  reference?: string | null;
  notes?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  lines: readonly SourceDocumentLine[];
  /**
   * False when the Inventory app is off: quantities only, no ledger rows.
   * Items that are not kept in stock never write one either way.
   */
  postStock: boolean;
  /** The caller's own problems (over-receipt), merged into one preflight. */
  problems?: readonly PostingProblem[];
  acknowledgedWarnings?: readonly string[];
};

/**
 * Creates and posts a receipt or shipment for another record, in its
 * transaction. Throws 422 or 409 with every problem, the caller's included,
 * before anything is written. Lines whose item is inspected on receipt go to
 * the site's inspection bin, whatever bin was asked for.
 */
export async function postSourceDocument(
  context: PostingContext,
  input: PostSourceDocumentInput,
): Promise<{ documentId: string; number: string }> {
  return createAndPostForSource(context, input);
}

export {
  type DocumentSourceHandler,
  registerDocumentSource,
} from "./sources";
