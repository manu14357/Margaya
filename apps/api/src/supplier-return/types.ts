// Names shared by the supplier return files.

export const SUPPLIER_RETURN_RECORD_TYPE = "supplier_return" as const;
export const SUPPLIER_RETURN_NOT_FOUND = "Supplier return not found";

export const SUPPLIER_RETURN_EVENTS = [
  "supplier_return.created",
  "supplier_return.updated",
  "supplier_return.shipped",
  "supplier_return.unshipped",
  "supplier_return.cancelled",
  "supplier_return.reopened",
] as const;
export type SupplierReturnEvent = (typeof SUPPLIER_RETURN_EVENTS)[number];

/** Ids, the number and statuses: never a price, a quantity or a reason. */
export type SupplierReturnEventData = {
  workspaceId: string;
  returnId: string;
  number: string;
  supplierId: string;
  purchaseOrderId: string | null;
  status: string;
  userId: string | null;
};

export const MAX_RETURN_LINES = 200;
export const MAX_RETURN_TEXT = 200;
export const MAX_RETURN_NOTES = 4_000;
