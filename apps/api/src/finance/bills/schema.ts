import {
  SUPPLIER_BILL_KINDS,
  SUPPLIER_BILL_STATUSES,
  SUPPLIER_CREDIT_REASONS,
} from "../../database/schema";
import { z } from "../../openapi";
import { signatureBodySchema } from "../../signature/schema";
import { INPUT_DAY_MESSAGE, isInputDay } from "../../utils/calendar-date";
import { readAtField } from "../../utils/read-at";

// Request schemas of the supplier bill routes.

const decimal = z.string().trim().min(1).max(40).openapi({
  description: "A decimal number as text, for example 12.5.",
});
const day = z
  .string()
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({ description: "A calendar date, YYYY-MM-DD." });
const id = z.string().min(1).max(64);

export const workspaceParam = z.object({ workspaceId: z.string().min(1) });
export const billParam = z.object({
  workspaceId: z.string().min(1),
  billId: id,
});
export const billLineParam = z.object({
  workspaceId: z.string().min(1),
  billId: id,
  lineId: id,
});

const billFilters = {
  status: z.enum(SUPPLIER_BILL_STATUSES).optional(),
  supplierId: id.optional(),
  q: z.string().trim().max(200).optional(),
  unpaid: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true")
    .openapi({ description: "Only approved bills without a paid date." }),
  kind: z.enum(SUPPLIER_BILL_KINDS).optional().openapi({
    description: "Only bills, or only credits from suppliers.",
  }),
  supplierReturnId: id.optional().openapi({
    description: "Only the credits for this supplier return.",
  }),
};
export const listBillsQuery = z.object({
  ...billFilters,
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});
export const exportBillsQuery = z.object(billFilters);
export const billPdfQuery = z.object({
  locale: z.string().trim().max(20).optional().openapi({
    description: "The language printed; yours when left out.",
  }),
  paper: z.enum(["a4", "letter"]).optional(),
});

export const billableOrdersQuery = z.object({
  supplierId: id.openapi({ description: "The supplier to bill." }),
});

export const tieOutQuery = z.object({ supplierId: id.optional() });

export const priceVarianceQuery = z.object({
  from: day.optional(),
  to: day.optional(),
  supplierId: id.optional(),
  itemId: id.optional(),
});

const lineFields = {
  orderLineId: id.nullable().optional().openapi({
    description:
      "The purchase order line billed. Its item, description, price and tax code fill what the line leaves out.",
  }),
  receiptId: id.nullable().optional().openapi({
    description: "The receipt the line bills, when the supplier names one.",
  }),
  description: z.string().trim().max(500).nullable().optional(),
  unitPrice: decimal.nullable().optional().openapi({
    description: "Price of one purchase unit. The order's price when left out.",
  }),
  taxCodeId: id.nullable().optional().openapi({
    description:
      "The purchase tax code. The order line's code and rate when left out; a code that is turned off can stay but not be picked.",
  }),
  creditReason: z.enum(SUPPLIER_CREDIT_REASONS).nullable().optional().openapi({
    description:
      "Only on a credit: returned (goods sent back), not_received (billed, but the goods never came), price (a lower price or a discount, also when left out) or fee (what the supplier keeps, taken off the credit).",
  }),
};

export const billLineBody = z
  .object({ ...lineFields, quantity: decimal })
  .openapi("SupplierBillLineInput");

export const updateBillLineBody = z
  .object({
    ...lineFields,
    quantity: decimal.optional(),
    readAt: readAtField,
  })
  .openapi("UpdateSupplierBillLineRequest");

export const createBillBody = z
  .object({
    supplierId: id,
    kind: z.enum(SUPPLIER_BILL_KINDS).optional().openapi({
      description:
        "credit: a credit from the supplier, with positive lines. A bill when left out.",
    }),
    creditedBillId: id.nullable().optional().openapi({
      description:
        "Of a credit: the approved bill it corrects. Without lines it fills with what was sent back, what never came and what was billed above the receipt price.",
    }),
    supplierReturnId: id.nullable().optional().openapi({
      description:
        "Of a credit: the shipped return it answers. Without lines it fills with the goods sent back at the price billed, and the restocking fee.",
    }),
    supplierReference: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .optional()
      .openapi({
        description: "The supplier's own invoice number.",
      }),
    billDate: day.nullable().optional().openapi({
      description: "The date on the bill; today when left out.",
    }),
    dueDate: day.nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    currency: z.string().trim().length(3).nullable().optional().openapi({
      description:
        "Only for a bill without orders; otherwise the orders' currency.",
    }),
    orderIds: z.array(id).max(50).optional().openapi({
      description: "Purchase orders of the supplier, all in one currency.",
    }),
    fromReceipts: z.boolean().optional().openapi({
      description:
        "Fill the lines with what the orders received and no bill counts yet. On when left out, unless `lines` are given.",
    }),
    lines: z.array(billLineBody).max(200).optional().openapi({
      description: "The bill's lines, created with it.",
    }),
  })
  .openapi("CreateSupplierBillRequest");

export const updateBillBody = z
  .object({
    supplierReference: z.string().trim().max(120).nullable().optional(),
    billDate: day.optional(),
    dueDate: day.nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    readAt: readAtField,
  })
  .openapi("UpdateSupplierBillRequest");

export const addBillLinesBody = z
  .object({
    lines: z.array(billLineBody).max(200).optional(),
    fromOrderIds: z.array(id).max(50).optional().openapi({
      description:
        "Add what these orders received and no bill counts yet, one line per order line.",
    }),
  })
  .openapi("AddSupplierBillLinesRequest");

export const approveBillBody = z
  .object({
    overrideReason: z.string().trim().max(500).nullable().optional().openapi({
      description:
        "Approve a bill that does not match its orders and receipts: say why.",
    }),
    signature: signatureBodySchema.nullable().optional(),
  })
  .openapi("ApproveSupplierBillRequest");

export const paidBillBody = z
  .object({
    paidOn: day.nullable().openapi({
      description: "The day the bill was paid; null clears it.",
    }),
  })
  .openapi("MarkSupplierBillPaidRequest");

export const voidBillBody = z
  .object({ reason: z.string().trim().min(1).max(500) })
  .openapi("VoidSupplierBillRequest");
