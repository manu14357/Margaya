import { INCOTERMS, WITHIN_TOLERANCE_MODES } from "../database/schema";
import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";
import { supplierMachine } from "./suppliers";
import {
  MAX_IMPORT_BYTES,
  MAX_ITEM_IMPORT_BYTES,
  MAX_LEAD_TIME_DAYS,
  MAX_NOTES,
  MAX_PRICE_BREAKS,
  MAX_STAGE_NAME,
  MAX_STAGES,
} from "./types";

const id = z.string().min(1).max(64);
const line = z.string().max(500).nullable().optional();
const notes = z.string().max(MAX_NOTES).nullable().optional();
const decimal = z.string().min(1).max(40).openapi({
  description: "A decimal number as text, for example 12.5.",
});
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => {
      const date = new Date(`${value}T00:00:00Z`);
      return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
      );
    },
    { message: "Not a calendar date" },
  )
  .openapi({ description: "A calendar date, YYYY-MM-DD." });
const leadTimeDays = z
  .number()
  .int()
  .min(0)
  .max(MAX_LEAD_TIME_DAYS)
  .nullable()
  .optional();
const page = {
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
};

export const workspaceParam = z.object({ workspaceId: z.string() });
export const supplierParam = workspaceParam.extend({ supplierId: z.string() });
export const contactParam = supplierParam.extend({ contactId: z.string() });
export const locationParam = supplierParam.extend({ locationId: z.string() });
export const supplierItemParam = supplierParam.extend({
  supplierItemId: z.string(),
});
export const requestParam = workspaceParam.extend({ taskId: z.string() });

/** The list's filters; the CSV export reads the same ones. */
export const listSuppliersFilters = {
  q: z.string().max(200).optional(),
  status: z
    .enum(["active", "pending", "inactive", "rejected", "usable", "all"])
    .optional()
    .openapi({
      description:
        "One status, usable (active and pending: what can be ordered from) or all. Default all.",
    }),
  approval: z.enum(["approved", "not_approved"]).optional(),
  stage: z.string().max(MAX_STAGE_NAME).optional(),
  itemId: id.optional().openapi({
    description: "Only suppliers that sell this item.",
  }),
};
export const listSuppliersQuery = z.object({
  ...listSuppliersFilters,
  cursor: z.string().max(1_000).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const supplierFields = {
  stage: line,
  currency: z.string().max(10).optional().openapi({
    description:
      "ISO 4217 code for orders; the company profile's when left out.",
  }),
  website: line,
  phone: line,
  email: line,
  paymentTerms: line,
  shippingMethod: line.openapi({
    description:
      "How goods usually travel, such as road freight. Copied onto new orders.",
  }),
  incoterm: z.enum(INCOTERMS).nullable().optional().openapi({
    description: "Delivery terms. Copied onto new orders.",
  }),
  carrier: line.openapi({
    description: "Usual carrier. Copied onto new orders.",
  }),
  leadTimeDays,
  accountNumber: line.openapi({
    description: "Our account number at the supplier, printed on orders.",
  }),
  taxId: line,
  notes,
  externalRef: line,
  acknowledgedWarnings: acknowledgedWarningsField,
};

export const createSupplierBody = z
  .object({ name: z.string().min(1).max(400), ...supplierFields })
  .openapi("CreateSupplierRequest");
export const updateSupplierBody = z
  .object({ name: z.string().min(1).max(400).optional(), ...supplierFields })
  .openapi("UpdateSupplierRequest");

export const supplierStatusBody = z
  .object({
    action: z
      .enum(
        Object.keys(supplierMachine.actions) as [
          keyof typeof supplierMachine.actions,
          ...(keyof typeof supplierMachine.actions)[],
        ],
      )
      .openapi({
        description:
          "submit asks for approval, withdraw takes it back, approve and reject decide (supplier:approve), deactivate turns the supplier off and reactivate turns it on.",
      }),
    note: z.string().max(500).nullable().optional(),
  })
  .openapi("SupplierStatusRequest");

const contactFields = {
  email: line,
  phone: line,
  role: line,
  isDefault: z.boolean().optional(),
};
export const createContactBody = z
  .object({ name: z.string().min(1).max(400), ...contactFields })
  .openapi("CreateSupplierContactRequest");
export const updateContactBody = z
  .object({ name: z.string().min(1).max(400).optional(), ...contactFields })
  .openapi("UpdateSupplierContactRequest");

const locationFields = {
  addressLine1: line,
  addressLine2: line,
  city: line,
  region: line,
  postalCode: line,
  country: line,
  isDefault: z.boolean().optional(),
};
export const createLocationBody = z
  .object({ name: z.string().min(1).max(400), ...locationFields })
  .openapi("CreateSupplierLocationRequest");
export const updateLocationBody = z
  .object({ name: z.string().min(1).max(400).optional(), ...locationFields })
  .openapi("UpdateSupplierLocationRequest");

export const listItemsQuery = z.object({
  q: z.string().max(200).optional(),
  ...page,
});
export const itemSuppliersQuery = z.object({ itemId: id, ...page });

const supplierItemFields = {
  supplierPartNumber: line,
  purchaseUnitId: id.nullable().optional().openapi({
    description:
      "The unit the supplier sells in. Null is the item's own unit. Prices are per this unit.",
  }),
  conversionFactor: decimal.nullable().optional().openapi({
    description:
      "How many of the item's own unit one purchase unit holds. Found from the unit conversions when left out.",
  }),
  minOrderQuantity: decimal.nullable().optional(),
  orderMultiple: decimal.nullable().optional(),
  leadTimeDays,
  preferred: z.boolean().optional().openapi({
    description: "The item's preferred supplier; the earlier one steps back.",
  }),
  active: z.boolean().optional(),
  notes,
};
export const createSupplierItemBody = z
  .object({ itemId: id, ...supplierItemFields })
  .openapi("CreateSupplierItemRequest");
export const updateSupplierItemBody = z
  .object({
    ...supplierItemFields,
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("UpdateSupplierItemRequest");

export const setPricesBody = z
  .object({
    prices: z
      .array(
        z.object({
          minQuantity: decimal.openapi({
            description: "The price applies from this quantity on.",
          }),
          unitPrice: decimal,
          currency: z.string().max(10),
          validFrom: day.nullable().optional(),
        }),
      )
      .max(MAX_PRICE_BREAKS),
  })
  .openapi("SetSupplierItemPricesRequest");

export const importSuppliersBody = z
  .object({
    csv: z.string().max(MAX_IMPORT_BYTES).openapi({
      description:
        "The CSV text (UTF-8, comma, semicolon or tab separated) with a header row.",
    }),
    dryRun: z.boolean().optional().openapi({
      description:
        "Check the file and report what would change, writing nothing.",
    }),
    existing: z.enum(["skip", "update"]).optional().openapi({
      description:
        "What to do with suppliers already there: skip (default) leaves them alone, update changes the fields the file gives. A blank cell never clears a value.",
    }),
    checkedAt: z.iso.datetime().optional().openapi({
      description:
        "checkedAt of the dry run. A supplier changed since then is refused instead of written over.",
    }),
  })
  .openapi("ImportSuppliersRequest");

export const importSupplierItemsBody = z
  .object({
    csv: z.string().max(MAX_ITEM_IMPORT_BYTES).openapi({
      description:
        "The CSV text (UTF-8, comma, semicolon or tab separated) with a header row.",
    }),
    dryRun: z.boolean().optional().openapi({
      description:
        "Check the file and report what would change, writing nothing.",
    }),
    existing: z.enum(["skip", "update"]).optional().openapi({
      description:
        "What to do with items already on the supplier's list: skip (default) leaves them and their prices alone, update writes the fields and price breaks the file gives. A blank cell never clears a value, and a price break the file leaves out stays.",
    }),
    checkedAt: z.iso.datetime().optional().openapi({
      description:
        "checkedAt of the dry run. When the supplier, its items or its prices changed since then, nothing is written.",
    }),
  })
  .openapi("ImportSupplierItemsRequest");

export const updateSettingsBody = z
  .object({
    overReceiptTolerancePct: z
      .string()
      .regex(/^\d{1,3}(\.\d{1,2})?$/)
      .refine((value) => Number(value) <= 100, { message: "At most 100" })
      .optional()
      .openapi({
        description:
          "How far above the ordered quantity a receipt may go, in percent from 0 to 100. Anything above it is refused.",
      }),
    overReceiptWithinTolerance: z.enum(WITHIN_TOLERANCE_MODES).optional(),
    requirePromisedDate: z.boolean().optional(),
    requireSupplierContact: z.boolean().optional(),
    requireApprovedSupplier: z.boolean().optional(),
    supplierStages: z.array(z.string().max(200)).max(MAX_STAGES).optional(),
    renamedStages: z
      .record(z.string().max(200), z.string().max(200))
      .optional()
      .openapi({
        description:
          "Old stage name to new one, with supplierStages: suppliers move along. A stage that is gone without this is cleared from its suppliers.",
      }),
    requestProjectId: id.nullable().optional(),
    approvalProjectId: id.nullable().optional(),
    defaultTerms: notes,
    shareLinkDays: z.number().int().min(1).max(365).optional(),
    requestDoneOnOrder: z.boolean().optional().openapi({
      description:
        "Move a request's task to the project's first done column once it is ordered. Off by default.",
    }),
  })
  .openapi("UpdatePurchasingSettingsRequest");

export const listRequestsQuery = z.object({
  q: z.string().max(200).optional(),
  status: z.enum(["open", "ordered", "closed", "all"]).optional().openapi({
    description:
      "open: not ordered and not closed; ordered; closed: closed without an order; all (default).",
  }),
  ...page,
});

export const createRequestBody = z
  .object({
    title: z.string().min(1).max(500),
    description: notes,
    neededBy: day.nullable().optional(),
    supplierId: id.nullable().optional(),
    items: z
      .array(z.object({ itemId: id, quantity: decimal }))
      .max(50)
      .optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: z.string().min(8).max(200).optional().openapi({
      description:
        "Sent again with the same key, the request answers the first task and makes no second one.",
    }),
  })
  .openapi("CreatePurchaseRequestRequest");

export const orderFromRequestBody = z
  .object({
    supplierId: id,
    idempotencyKey: z.string().min(8).max(200).optional().openapi({
      description:
        "Sent again with the same key, the request answers the first order and makes no second one.",
    }),
  })
  .openapi("OrderFromRequestRequest");
