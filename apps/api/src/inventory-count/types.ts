import type { InventoryCountStatus } from "../database/schema";
import { defineStatusMachine } from "../utils/posting";

// Names, limits and the status machine of stock counts.

export const COUNT_NOT_FOUND = "Stock count not found";
export const COUNT_LINE_NOT_FOUND = "Count line not found";
export const COUNT_NOT_OPEN =
  "This count is not open for counting. Start or reopen it first.";
export const MOVED_SINCE_COUNTED =
  "Stock moved here since the first result. Count the whole place again and replace the result.";
export const ALREADY_COUNTED_CODE = "ALREADY_COUNTED";
export const LOT_UNKNOWN_CODE = "LOT_UNKNOWN";
export const APPROVAL_PROJECT_REQUIRED_CODE = "APPROVAL_PROJECT_REQUIRED";

/** Lines a freeze may list; a larger area is counted in parts. */
export const MAX_COUNT_LINES = 10_000;
export const MAX_SCOPE_IDS = 200;
export const MAX_IMPORT_ROWS = 10_000;
export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;
export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;

/** Statuses whose lines no other count may take. */
export const OPEN_COUNT_STATUSES = [
  "counting",
  "confirmed",
  "in_approval",
] as const satisfies readonly InventoryCountStatus[];

export const COUNT_VIEWS = [
  "all",
  "uncounted",
  "counted",
  "different",
  "found",
] as const;
export type CountView = (typeof COUNT_VIEWS)[number];

/** Published after the commit; ids and counts of lines, never quantities. */
export const COUNT_POSTED_EVENT = "inventory.count_posted" as const;
export const COUNT_CANCELLED_EVENT = "inventory.count_cancelled" as const;
export type CountEvent = {
  workspaceId: string;
  countId: string;
  number: string;
  siteId: string;
  userId: string | null;
  /** Posted only: how many lines were counted, and how many differed. */
  lines?: number;
  changed?: number;
};

// Posting also needs stock:adjust: it changes stock, and what it answers
// (short bins, differences) tells what the books hold. A person who may only
// count must not learn that from a blind count, not even by trying to post.
export const countMachine = defineStatusMachine({
  name: "inventory_count",
  states: [
    "draft",
    "counting",
    "confirmed",
    "in_approval",
    "posted",
    "cancelled",
  ],
  groups: { open: OPEN_COUNT_STATUSES, done: ["posted", "cancelled"] },
  actions: {
    start: { from: ["draft"], to: "counting" },
    confirm: { from: ["counting"], to: "confirmed" },
    reopen: { from: ["confirmed", "in_approval"], to: "counting" },
    post: {
      from: ["confirmed"],
      to: "posted",
      permission: { stock: ["adjust"] },
    },
    cancel: {
      from: ["draft", "counting", "confirmed", "in_approval"],
      to: "cancelled",
    },
  },
});
