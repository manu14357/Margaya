import type {
  ItemKind,
  ItemRevisionStatus,
  ItemSupersessionMode,
  ItemSupply,
  ItemTracking,
  TaskItemRole,
} from "../database/schema";

// The Items app's names and limits, shared by its routes, services, record
// registration and import.

export const ITEMS_APP_KEY = "items" as const;
/** The app-record type (task links, history, search, scan, files, export). */
export const ITEM_RECORD_TYPE = "item" as const;
/** The numbering sequence of new item numbers. */
export const ITEM_SEQUENCE_KEY = "item" as const;

export {
  ITEM_KINDS,
  ITEM_REVISION_STATUSES,
  ITEM_SUPERSESSION_MODES,
  ITEM_SUPPLIES,
  ITEM_TRACKINGS,
  TASK_ITEM_ROLES,
} from "../database/schema";
export type {
  ItemKind,
  ItemRevisionStatus,
  ItemSupersessionMode,
  ItemSupply,
  ItemTracking,
  TaskItemRole,
};

/**
 * The tracking choices offered today. Batch and serial need the Lots app
 * (phase 4); until then the API refuses them everywhere, imports included.
 */
export const OFFERED_TRACKINGS = ["none", "quantity"] as const;
export type OfferedTracking = (typeof OFFERED_TRACKINGS)[number];

export const RELEASE_CONTROLS = ["off", "warn", "enforce"] as const;
export type ReleaseControl = (typeof RELEASE_CONTROLS)[number];
export const NUMBER_MODES = ["auto", "manual"] as const;
export type NumberMode = (typeof NUMBER_MODES)[number];

export const DEFAULT_ITEM_SETTINGS = {
  releaseControl: "warn" as ReleaseControl,
  numberMode: "auto" as NumberMode,
};

export const MAX_NUMBER = 64;
export const MAX_REVISION = 16;
export const MAX_NAME = 200;
export const MAX_DESCRIPTION = 10_000;
export const MAX_EXTERNAL_REF = 200;
export const MAX_EXTERNAL_URL = 2_000;
export const MAX_PROPERTIES = 50;
export const MAX_PROPERTY_KEY = 60;
export const MAX_PROPERTY_VALUE = 500;
export const MAX_CATEGORY_NAME = 80;
export const MAX_CATEGORIES = 500;
export const MAX_ITEMS_PER_WORKSPACE = 200_000;
export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;
export const MAX_BULK_ITEMS = 200;
export const MAX_ITEMS_PER_TASK = 50;
export const MAX_IMPORT_ROWS = 5_000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_NOTE = 2_000;
/** Supersession chains longer than this are refused (and never walked). */
export const MAX_SUPERSESSION_HOPS = 10;

/** Fields a released (or obsolete) revision guards under release control. */
export const ENGINEERING_FIELDS = ["unitId", "supply", "tracking"] as const;

export type ItemProblemCode =
  | "item_inactive"
  | "item_unreleased_new"
  | "item_obsolete"
  | "item_superseded"
  | "item_draft_revision"
  | "item_released"
  | "no_active_method";

export type ItemRevisionAction =
  | "release"
  | "obsolete"
  | "new_revision"
  | "delete";
