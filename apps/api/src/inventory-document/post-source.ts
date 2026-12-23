import type { Incoterm, InventorySourceType } from "../database/schema";
import type { LotQuantity } from "../lot/service";
import type { PostingContext, PostingProblem } from "../utils/posting";
import { createAndPostForSource } from "./post";

// The contract of records that move stock through Inventory: purchase orders,
// work orders, sales orders, service jobs and customer returns. Such a
// record keeps no receipt or shipment of its own: it
// calls `postSourceDocument` inside its own safe posting, with its own row
// and lines already locked, and registers what a void or a correction of
// one of those documents gives back.
//
// Lock order, so two postings never deadlock: the source record, then stock
// balances. A void therefore runs the source's `onReversed` before it
// touches stock.
//
// What each source may post:
// - purchase_order: receipts.
// - work_order: receipts (its output) and issues.
// - sales_order: shipments to the customer.
// - service_job: issues (parts used, or brought back with direction "in").
// - service_return: a receipt of what the customer sent, then per decision a
//   transfer back into stock, an adjustment (scrap) or a shipment back to the
//   customer. Returned goods never count as available before that decision:
//   without a bin they go to the site's inspection location, a bin whose
//   stock is available is refused, and batches and serials are held until a
//   later document of the same return line takes them. Voiding one puts the
//   hold back or takes it off. Give every document the return line's id as
//   `sourceLineId`.

export type SourceDocumentLine = {
  /** Null for a service or a typed-in line: the quantity is only recorded. */
  itemId: string | null;
  description?: string | null;
  /** In the item's own unit. */
  quantity: string;
  /** Left out or null: the item's usual bin at the site. */
  binId?: string | null;
  /** Transfers: where it goes. Left out or null: the item's usual bin. */
  toBinId?: string | null;
  sourceLineId: string;
  note?: string | null;
  /** Issues and adjustments: "in" adds to stock. Left out: out. */
  direction?: "in" | "out";
  /** Adjustments: why; one of kind "scrap" books the pieces as scrap. */
  reasonId?: string | null;
  /** Batch and serial items: which lots, adding up to the quantity. */
  lots?: readonly LotQuantity[];
  /**
   * Shipments: what the source line asks for and what was posted on it
   * before. With it the workspace's over-shipment rule runs here.
   */
  limit?: { ordered: string; alreadyPosted: string };
};

export type PostSourceDocumentInput = {
  workspaceId: string;
  userId: string;
  /** A transfer stays inside the site. */
  kind: "receipt" | "shipment" | "issue" | "transfer" | "adjustment";
  /** Null only with `postStock` false: an order may have no site then. */
  siteId: string | null;
  /** YYYY-MM-DD. */
  postingDate: string;
  source: { type: InventorySourceType; id: string };
  partnerName?: string | null;
  reference?: string | null;
  notes?: string | null;
  shippingMethod?: string | null;
  incoterm?: Incoterm | null;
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

export type PostedSourceDocument = {
  documentId: string;
  number: string;
  /** One per line asked for, in the same order. */
  lines: {
    id: string;
    sourceLineId: string;
    itemId: string | null;
    quantity: string;
    lots: { lotId: string; quantity: string }[];
  }[];
};

/**
 * Creates and posts a stock document for another record, in its
 * transaction. Throws 422 or 409 with every problem, the caller's included,
 * before anything is written. Lines whose item is inspected on receipt go to
 * the site's inspection bin, whatever bin was asked for; what a customer
 * sends back is judged by its return instead. An adjustment that a policy
 * wants approved is refused: it is made in Inventory then.
 */
export async function postSourceDocument(
  context: PostingContext,
  input: PostSourceDocumentInput,
): Promise<PostedSourceDocument> {
  return createAndPostForSource(context, input);
}

export {
  type DocumentSourceHandler,
  registerDocumentSource,
} from "./sources";
