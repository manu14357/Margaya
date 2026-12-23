// Names and limits of the stock lists, bins, planning and kanban part of the
// Inventory app.

/** App-record type of a bin: history, search and favourites. */
export const BIN_RECORD_TYPE = "inventory_location" as const;
/** The Stock tab's list as a file; no record of its own. */
export const STOCK_LIST_TYPE = "inventory_stock" as const;

export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;
/** Rows of one CSV export. */
export const MAX_EXPORT_ROWS = 10_000;
/** Choices a picker shows at once; people type to narrow them. */
export const MAX_OPTIONS = 50;
/** Ids one request may ask labels for. */
export const MAX_OPTION_IDS = 200;
/** Bins listed per item; the totals still count every bin. */
export const MAX_BINS_PER_ITEM = 500;

export const STOCK_VIEWS = ["all", "in_stock", "below", "negative"] as const;
export type StockView = (typeof STOCK_VIEWS)[number];

export const BIN_VIEWS = ["active", "inactive", "all"] as const;
export type BinView = (typeof BIN_VIEWS)[number];

/** What people filter movements by; each covers one or more entry types. */
export const MOVEMENT_KINDS = [
  "receipt",
  "shipment",
  "move",
  "adjust",
  "count",
  "scrap",
  "issue",
  "output",
  "lot",
] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

export const MAX_STORAGE_TYPES = 10;
export const MAX_STORAGE_TYPE = 40;
/** Register locations turned into bins in one request. */
export const MAX_ADOPT = 500;
/** Bins of one workspace; they do not count against the register's cap. */
export const MAX_BINS = 50_000;
export const MAX_LEAD_TIME_DAYS = 3_650;

export const MAX_OPENING_ROWS = 5_000;
export const MAX_OPENING_BYTES = 2 * 1024 * 1024;

/**
 * How long a closed reorder task keeps a still short item quiet when the
 * item has no lead time: closing it usually means the goods are ordered.
 */
export const DEFAULT_REORDER_WAIT_DAYS = 7;

/** Card actions: a task, a transfer, a draft work order (make) or purchase order. */
export const OFFERED_KANBAN_ACTIONS = [
  "task",
  "transfer",
  "make",
  "purchase",
] as const;
export type OfferedKanbanAction = (typeof OFFERED_KANBAN_ACTIONS)[number];
export const KANBAN_VIEWS = ["active", "open", "inactive", "all"] as const;
export type KanbanView = (typeof KANBAN_VIEWS)[number];

/** How far a card's refill is. */
export const KANBAN_REFILL_STATES = ["open", "hidden"] as const;
