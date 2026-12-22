import {
  INCOTERMS,
  PURCHASE_ORDER_STATUSES,
  SUPPLIER_STATUSES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { recordImportReportSchema } from "../record-import";
import { allowedActionsField } from "../utils/posting";
import { REQUEST_BLOCKS } from "./requests";
import { PRICE_SOURCES } from "./types";

// Responses of the supplier folder. The one place with prices is
// supplierItemSchema.prices, where unitPrice is null without the right to
// see them.

const status = z.enum(SUPPLIER_STATUSES);
const person = z.object({ id: z.string(), name: z.string() }).nullable();
const supplierRef = z.object({
  id: z.string(),
  number: z.string(),
  name: z.string(),
});

export const supplierContactSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    role: z.string().nullable(),
    isDefault: z.boolean(),
  })
  .openapi("SupplierContact");

export const supplierLocationSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    addressLine1: z.string().nullable(),
    addressLine2: z.string().nullable(),
    city: z.string().nullable(),
    region: z.string().nullable(),
    postalCode: z.string().nullable(),
    country: z.string().nullable(),
    isDefault: z.boolean(),
  })
  .openapi("SupplierLocation");

export const supplierSummarySchema = supplierRef
  .extend({
    status,
    approved: z.boolean(),
    stage: z.string().nullable(),
    currency: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    leadTimeDays: z.number().int().nullable(),
    itemCount: z.number().int(),
    contact: z
      .object({
        id: z.string(),
        name: z.string(),
        email: z.string().nullable(),
        phone: z.string().nullable(),
      })
      .nullable()
      .openapi({ description: "The default contact." }),
    updatedAt: responseTimestamp,
  })
  .openapi("SupplierSummary");

export const supplierListSchema = z
  .object({
    suppliers: z.array(supplierSummarySchema),
    total: z.number().int(),
    nextCursor: z.string().nullable(),
  })
  .openapi("SupplierList");

export const supplierDetailSchema = supplierRef
  .extend({
    status,
    stage: z.string().nullable(),
    currency: z.string(),
    website: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    paymentTerms: z.string().nullable(),
    shippingMethod: z.string().nullable(),
    incoterm: z.enum(INCOTERMS).nullable(),
    carrier: z.string().nullable(),
    leadTimeDays: z.number().int().nullable(),
    accountNumber: z.string().nullable(),
    taxId: z.string().nullable(),
    notes: z.string().nullable(),
    externalRef: z.string().nullable(),
    approval: z.object({
      approved: z.boolean(),
      approvedAt: nullableResponseTimestamp,
      approvedBy: person,
      required: z.boolean().openapi({
        description: "This workspace orders from approved suppliers only.",
      }),
      policyName: z.string().nullable().openapi({
        description:
          "The approval policy that decides about suppliers. With one, approval runs on a task and approve is refused.",
      }),
      task: z
        .object({
          id: z.string(),
          projectId: z.string(),
          key: z.string(),
          title: z.string(),
          statusName: z.string().nullable(),
        })
        .nullable(),
    }),
    contacts: z.array(supplierContactSchema),
    locations: z.array(supplierLocationSchema),
    itemCount: z.number().int(),
    orderCount: z.number().int().nullable().openapi({
      description: "Null without purchase_order:read.",
    }),
    stages: z.array(z.string()).openapi({
      description: "The stages this workspace uses.",
    }),
    canDelete: z.boolean(),
    allowedActions: allowedActionsField,
    createdAt: responseTimestamp,
    createdBy: person,
    updatedAt: responseTimestamp,
  })
  .openapi("SupplierDetail");

export const supplierItemSchema = z
  .object({
    id: z.string(),
    supplier: supplierRef.extend({
      status,
      approved: z.boolean(),
      currency: z.string(),
    }),
    item: z.object({
      id: z.string(),
      number: z.string(),
      revision: z.string(),
      name: z.string(),
      active: z.boolean(),
    }),
    supplierPartNumber: z.string().nullable(),
    unit: z.object({ id: z.string(), code: z.string() }),
    purchaseUnit: z.object({ id: z.string(), code: z.string() }),
    conversionFactor: z.string(),
    minOrderQuantity: z.string().nullable(),
    orderMultiple: z.string().nullable(),
    leadTimeDays: z.number().int().nullable(),
    supplierLeadTimeDays: z.number().int().nullable(),
    preferred: z.boolean(),
    active: z.boolean(),
    notes: z.string().nullable(),
    prices: z.array(
      z.object({
        id: z.string(),
        minQuantity: z.string(),
        unitPrice: z.string().nullable().openapi({
          description:
            "Per purchase unit. Null when the caller may not see prices (purchase_order:update or cost:read).",
        }),
        currency: z.string(),
        source: z.enum(PRICE_SOURCES),
        validFrom: z.string().nullable(),
      }),
    ),
    updatedAt: responseTimestamp,
  })
  .openapi("SupplierItem");

export const supplierItemListSchema = z
  .object({
    items: z.array(supplierItemSchema),
    total: z.number().int(),
    pricesHidden: z.boolean(),
  })
  .openapi("SupplierItemList");

export const deletedSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedSupplierRecord");

export const supplierImportReportSchema = recordImportReportSchema
  .extend({
    existing: z.enum(["skip", "update"]),
    checkedAt: z.string(),
    differences: z
      .array(
        z.object({
          number: z.string(),
          name: z.string(),
          fields: z.array(z.string()),
        }),
      )
      .openapi({
        description:
          "Suppliers the file differs from, with the fields, at most 200. In update mode these change; in skip mode they stay as they are.",
      }),
    similar: z
      .array(
        z.object({
          name: z.string(),
          number: z.string(),
          existingName: z.string(),
        }),
      )
      .openapi({
        description:
          "New rows that share a name, tax ID, web address or email with a supplier already there, at most 200.",
      }),
  })
  .openapi("SupplierImportReport");

const itemCount = z.number().int();

export const supplierItemImportReportSchema = recordImportReportSchema
  .extend({
    created: itemCount.openapi({ description: "Items added to the list." }),
    updated: itemCount.openapi({
      description: "Items on the list that changed, with or without prices.",
    }),
    existing: z.enum(["skip", "update"]),
    checkedAt: z.string(),
    items: z
      .object({ create: itemCount, update: itemCount, skip: itemCount })
      .openapi({
        description:
          "create, update and skip counted by item: a file has a row per price break.",
      }),
    differences: z
      .array(
        z.object({
          number: z.string(),
          revision: z.string(),
          name: z.string(),
          fields: z.array(z.string()),
          newPrices: itemCount,
          changedPrices: itemCount,
          leadTime: z
            .object({
              from: z.number().int().nullable(),
              to: z.number().int().nullable(),
            })
            .nullable()
            .openapi({ description: "The lead time before and after" }),
          priceChanges: z
            .array(
              z.object({
                minQuantity: z.string(),
                currency: z.string(),
                from: z.string().nullable(),
                to: z.string(),
              }),
            )
            .openapi({
              description:
                "Old and new prices, at most 20 per item; null from: a new price break",
            }),
        }),
      )
      .openapi({
        description:
          "Items on the list that the file differs from, with the fields and how many price breaks are new or changed, at most 200. In update mode these change; in skip mode they stay as they are. Never the prices themselves.",
      }),
    keptPrices: itemCount.openapi({
      description:
        "Saved price breaks of these items that the file leaves out. They stay.",
    }),
  })
  .openapi("SupplierItemImportReport");

const projectRef = z
  .object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    icon: z.string().nullable(),
  })
  .nullable();

export const purchasingSettingsSchema = z
  .object({
    overReceiptTolerancePct: z.string(),
    overReceiptWithinTolerance: z.enum(["warn", "silent"]),
    requirePromisedDate: z.boolean(),
    requireSupplierContact: z.boolean(),
    requireApprovedSupplier: z.boolean(),
    supplierStages: z.array(z.string()),
    requestProjectId: z.string().nullable(),
    approvalProjectId: z.string().nullable(),
    defaultTerms: z.string().nullable(),
    shareLinkDays: z.number().int(),
    requestDoneOnOrder: z.boolean().openapi({
      description:
        "Ordering a request moves its task to the project's first done column.",
    }),
    requestProject: projectRef.openapi({
      description: "Null when unset, gone, or not visible to the caller.",
    }),
    approvalProject: projectRef,
  })
  .openapi("PurchasingSettings");

export const requestProjectSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    created: z
      .boolean()
      .openapi({ description: "False when one was set already." }),
  })
  .openapi("PurchaseRequestProject");

export const purchaseRequestSchema = z
  .object({
    taskId: z.string(),
    key: z.string(),
    title: z.string(),
    projectId: z.string(),
    statusName: z.string().nullable(),
    group: z.string(),
    dueDate: nullableResponseTimestamp,
    createdAt: responseTimestamp,
    requester: person,
    itemCount: z.number().int(),
    supplier: supplierRef.nullable(),
    order: z
      .object({
        id: z.string(),
        number: z.string(),
        status: z.enum(PURCHASE_ORDER_STATUSES),
      })
      .nullable()
      .openapi({ description: "The order made from it, or the last one." }),
    blockedBy: z.enum(REQUEST_BLOCKS).nullable().openapi({
      description: "Why no order can be made from it now; null when one can.",
    }),
  })
  .openapi("PurchaseRequest");

export const purchaseRequestListSchema = z
  .object({
    project: projectRef.openapi({
      description: "The project requests go to; null when none is set.",
    }),
    projectHidden: z.boolean().openapi({
      description: "A project is set, but the caller can't see it.",
    }),
    requests: z.array(purchaseRequestSchema),
    total: z.number().int(),
    inIntake: z.number().int().openapi({
      description: "Requests waiting in the project's Intake.",
    }),
    formPath: z.string().nullable().openapi({
      description: "The public request form's path, while it is open.",
    }),
  })
  .openapi("PurchaseRequestList");

export const purchaseRequestDetailSchema = purchaseRequestSchema
  .extend({
    suggestedSupplier: supplierRef.nullable(),
    items: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        revision: z.string(),
        name: z.string(),
        quantity: z.string().nullable(),
        unitCode: z.string(),
      }),
    ),
  })
  .openapi("PurchaseRequestDetail");

export const createdOrderSchema = z
  .object({ id: z.string(), number: z.string() })
  .openapi("OrderFromRequest");

export const supplierPriceChangesSchema = z
  .object({
    changes: z.array(
      z.object({
        itemId: z.string(),
        itemNumber: z.string(),
        itemName: z.string(),
        minQuantity: z.string().openapi({
          description: "The price break, in the supplier item's purchase unit",
        }),
        currency: z.string(),
        currentPrice: z.string().nullable().openapi({
          description: "Null: a new price break",
        }),
        newPrice: z.string(),
        currentLeadTimeDays: z.number().int().nullable(),
        newLeadTimeDays: z.number().int().nullable().openapi({
          description: "Null: the lead time stays as it is",
        }),
        newItem: z.boolean().openapi({
          description: "The item is not on the supplier's list yet",
        }),
      }),
    ),
  })
  .openapi("SupplierPriceChanges");
