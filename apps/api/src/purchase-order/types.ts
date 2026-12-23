// Limits and shared words of the purchase-order folder.

export const MAX_LINES = 500;
export const MAX_TEXT = 200;
export const MAX_DESCRIPTION = 2_000;
export const MAX_NOTES = 5_000;
export const MAX_REASON = 500;
export const MAX_RECIPIENTS = 10;
export const MAX_LIST_LIMIT = 200;
export const DEFAULT_LIST_LIMIT = 50;
export const MAX_EXPORT_ROWS = 10_000;

export const ORDER_NOT_FOUND = "Purchase order not found";
export const LINE_NOT_FOUND = "Order line not found";

export const ORDER_LINE_KINDS = ["item", "service", "text"] as const;
export type OrderLineKind = (typeof ORDER_LINE_KINDS)[number];
