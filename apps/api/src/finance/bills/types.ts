// Names shared by the supplier bill files.

export const SUPPLIER_BILL_RECORD_TYPE = "supplier_bill" as const;
/** Credits are numbered on their own: SCR-. */
export const SUPPLIER_CREDIT_SEQUENCE = "supplier_credit" as const;
export const BILL_NOT_FOUND = "Bill not found";

export const SUPPLIER_BILL_EVENTS = [
  "supplier_bill.created",
  "supplier_bill.updated",
  "supplier_bill.matched",
  "supplier_bill.approved",
  "supplier_bill.paid",
  "supplier_bill.voided",
] as const;
export type SupplierBillEvent = (typeof SUPPLIER_BILL_EVENTS)[number];

/**
 * What every bill event carries: ids, the number and statuses, never an
 * amount, a price or a tax.
 */
export type SupplierBillEventData = {
  workspaceId: string;
  billId: string;
  number: string;
  supplierId: string;
  userId: string | null;
  status: string;
  /** bill, or credit: the supplier takes something off. */
  kind: "bill" | "credit";
  from?: string | null;
  matchResult?: string | null;
  /** Approved over a mismatch. The reason stays in the bill's history. */
  overridden?: boolean;
  /** Mark paid: true; cleared: false. */
  paid?: boolean;
};
