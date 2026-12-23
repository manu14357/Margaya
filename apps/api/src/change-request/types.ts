import type {
  ChangeRequestItemType,
  ChangeRequestStage,
  ItemSupersessionMode,
} from "../database/schema";

// The change request feature's names and limits, shared by its routes,
// services, record registration and MCP descriptions.

export {
  CHANGE_REQUEST_ITEM_TYPES,
  CHANGE_REQUEST_STAGES,
  ITEM_SUPERSESSION_MODES,
} from "../database/schema";
export type { ChangeRequestItemType, ChangeRequestStage, ItemSupersessionMode };

/** Change requests live in the Items app. */
export const CHANGE_REQUEST_APP_KEY = "items" as const;
/** The app-record type (history, search, favourites, scan, files, PDFs). */
export const CHANGE_REQUEST_RECORD_TYPE = "change_request" as const;
/** The numbering sequence: CR-0001, CR-0002, ... */
export const CHANGE_REQUEST_SEQUENCE_KEY = "change_request" as const;
/** The project template change requests are filed in. */
export const ENGINEERING_CHANGE_TEMPLATE_ID = "engineering-change" as const;

/** Stages whose engineering content is frozen (the method lock reads these). */
export const FROZEN_STAGES: readonly ChangeRequestStage[] = [
  "in_review",
  "approved",
];
/** Stages that still count as "open" for banners and warnings. */
export const OPEN_STAGES: readonly ChangeRequestStage[] = [
  "draft",
  "in_review",
  "approved",
];

/**
 * Template columns a change request's task follows as its stage moves (by
 * column slug). A project without one of these columns keeps the task put.
 */
export const STAGE_COLUMN_SLUGS: Partial<Record<ChangeRequestStage, string>> = {
  draft: "classifying",
  in_review: "change-board",
  approved: "implementing",
  released: "released",
  cancelled: "rejected",
};

export const MAX_TITLE = 500;
export const MAX_REASON = 10_000;
export const MAX_NOTE = 2_000;
export const MAX_CATEGORY_NAME = 80;
export const MAX_CATEGORIES = 100;
export const MAX_ITEMS_PER_CHANGE = 100;
export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;
export const MAX_APPROVERS = 20;
export const MAX_APPROVAL_REASON = 2_000;
/** History export rows per file; the export pages past it, never cuts. */
export const MAX_HISTORY_EXPORT_ROWS = 10_000;
