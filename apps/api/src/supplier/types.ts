// Limits and shared words of the supplier folder.

export const MAX_SUPPLIER_NAME = 200;
export const MAX_SHORT_TEXT = 200;
export const MAX_NOTES = 5_000;
export const MAX_LEAD_TIME_DAYS = 3_650;
export const MAX_CONTACTS = 100;
export const MAX_LOCATIONS = 50;
export const MAX_SUPPLIER_ITEMS = 5_000;
export const MAX_PRICE_BREAKS = 50;
export const MAX_STAGES = 30;
export const MAX_STAGE_NAME = 60;
export const MAX_IMPORT_ROWS = 5_000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
/** A supplier's items and prices: a row per price break. */
export const MAX_ITEM_IMPORT_ROWS = 20_000;
export const MAX_ITEM_IMPORT_BYTES = 5 * 1024 * 1024;

export const SUPPLIER_NOT_FOUND = "Supplier not found";
export const SUPPLIER_ITEM_NOT_FOUND = "Supplier item not found";

/** Where a saved price came from. */
export const PRICE_SOURCES = ["manual", "quote", "order"] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];
