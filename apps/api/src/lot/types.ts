// The Lots app's names, shared by the lot and lot-trace folders, the stock
// ledger and Production.

export const LOTS_APP_KEY = "lots" as const;

/** App-record types (history, links, search, scan, labels). */
export const LOT_RECORD_TYPE = "inventory_lot" as const;
export const RECALL_RECORD_TYPE = "lot_recall" as const;

/** Steps in a lot's history that say how much: only for who may see stock. */
export const LOT_QUANTITY_ACTIONS: ReadonlySet<string> = new Set([
  "split",
  "split_from",
  "merged_into",
]);

/** Numbering sequences; an item may also keep its own (itemLotSequence). */
export const BATCH_SEQUENCE_KEY = "lot_batch" as const;
export const SERIAL_SEQUENCE_KEY = "lot_serial" as const;
export const RECALL_SEQUENCE_KEY = "lot_recall" as const;
export const itemLotSequence = (itemId: string) => `lot_item_${itemId}`;

/**
 * Published after a lot, hold or recall changed without stock moving (stock
 * moves publish STOCK_CHANGED_EVENT); ids only.
 */
export const LOTS_CHANGED_EVENT = "lots.changed" as const;
export type LotsChangedEvent = { workspaceId: string; lotIds: string[] };

/** What notifications, webhooks and rules hear about. */
export const LOT_EVENTS = {
  created: "lot.created",
  statusChanged: "lot.status_changed",
  expiring: "lot.expiring",
  recallOpened: "lot.recall_opened",
  recallClosed: "lot.recall_closed",
} as const;
