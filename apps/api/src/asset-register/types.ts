// The asset and location register: a list of things tasks point at. It is
// a register, not a maintenance or inventory system, so it holds no
// quantities, costs, meters or spare parts.

export const REGISTER_ITEM_KINDS = ["asset", "location"] as const;
export type RegisterItemKind = (typeof REGISTER_ITEM_KINDS)[number];

export const REGISTER_ITEM_STATUSES = [
  "in_service",
  "out_of_service",
  "retired",
] as const;
export type RegisterItemStatus = (typeof REGISTER_ITEM_STATUSES)[number];

/** A free-form property ("Serial number": "SN-4471"). */
export type RegisterItemProperty = { key: string; value: string };

export const MAX_ITEM_NAME = 200;
export const MAX_ITEM_CODE = 64;
export const MAX_ITEM_NOTES = 10_000;
export const MAX_PROPERTIES = 20;
export const MAX_PROPERTY_KEY = 80;
export const MAX_PROPERTY_VALUE = 500;
export const MAX_EXTERNAL_REF = 200;
export const MAX_EXTERNAL_URL = 2_000;
export const MAX_ITEM_PROJECTS = 100;
/** Site > area > line > cell > spot: deep enough for a plant or warehouse. */
export const MAX_LOCATION_DEPTH = 5;
export const MAX_ITEMS_PER_WORKSPACE = 20_000;
export const MAX_ASSETS_PER_TASK = 20;
export const MAX_IMPORT_ROWS = 2_000;

/** Codes print on labels: letters, digits and a few separators. */
export const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-/]*$/;
