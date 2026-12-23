// Limits and words of customer returns.

export const MAX_RETURN_LINES = 100;
export const MAX_DESCRIPTION = 500;
export const MAX_LINE_REASON = 1_000;
export const MAX_NOTE = 1_000;
export const MAX_NOTES = 10_000;

export const RETURN_NOT_FOUND = "Return not found";
export const RETURN_LINE_NOT_FOUND = "Return line not found";
export const RETURN_LINE_TARGET = "service_return_line" as const;

/** Where received goods go: on hold in stock, or straight to a repair job. */
export const RECEIVE_TO = ["hold", "repair"] as const;
export type ReceiveTo = (typeof RECEIVE_TO)[number];

/** What happens to the goods of a decided line. */
export const GOODS_TO = ["stock", "scrap", "customer"] as const;
export type GoodsTo = (typeof GOODS_TO)[number];

/** "15.00" reads 15. */
export const plainPercent = (value: string) => String(Number(value));
