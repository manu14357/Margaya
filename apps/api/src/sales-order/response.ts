import {
  SALES_FULFILMENTS,
  SALES_INVOICE_STATUSES,
  SALES_LINE_KINDS,
  SALES_ORDER_STATUSES,
} from "../database/schema";
import { companyTotalFields, salesTaxRowsField } from "../finance/sales-tax";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField, postingProblemSchema } from "../utils/posting";

const status = z.enum(SALES_ORDER_STATUSES);
const day = z.string().nullable();
const quantity = z
  .string()
  .openapi({ description: "Decimal text, in the line's unit." });
const money = z.string().nullable().openapi({
  description:
    "Decimal text in the order's currency. Null when you may not see sales prices.",
});
const named = z.object({ id: z.string(), name: z.string() });
const numbered = z.object({ id: z.string(), number: z.string() });
const task = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  projectId: z.string(),
});

export const orderSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status,
    customer: named,
    customerPo: z.string().nullable(),
    owner: named.nullable(),
    orderDate: day,
    dueDate: day.openapi({
      description: "The first day something still to ship is promised for.",
    }),
    late: z.boolean(),
    currency: z.string(),
    total: money,
    lineCount: z.number().openapi({ description: "Without charges." }),
    shippedLineCount: z.number(),
    createdAt: responseTimestamp,
  })
  .openapi("SalesOrderSummary");

export const orderListSchema = z
  .object({ orders: z.array(orderSummarySchema), total: z.number() })
  .openapi("SalesOrderList");

const workSchema = z.object({
  id: z.string(),
  quantity,
  done: z.boolean(),
  cancelled: z.boolean(),
  task: task
    .extend({ status: z.string().nullable() })
    .nullable()
    .openapi({ description: "Null in a project you can't see." }),
  workOrder: numbered.extend({ status: z.string() }).nullable(),
});

export const orderLineSchema = z
  .object({
    id: z.string(),
    kind: z.enum(SALES_LINE_KINDS),
    item: z
      .object({
        id: z.string(),
        number: z.string(),
        name: z.string(),
        unitCode: z.string(),
        tracking: z.string(),
      })
      .nullable(),
    description: z.string(),
    customerPartNumber: z.string().nullable(),
    unitId: z.string().nullable(),
    unitCode: z.string().nullable(),
    quantity,
    shippedQuantity: quantity,
    invoicedQuantity: quantity,
    toShipQuantity: quantity,
    toInvoiceQuantity: quantity,
    availableQuantity: quantity.nullable().openapi({
      description:
        "In stock at the order's site. Null when it isn't counted, nothing is left to ship, or you may not see stock.",
    }),
    unitPrice: money,
    discountPercent: money,
    priceSource: z.string().nullable(),
    priceTrace: z.string().nullable().openapi({
      description:
        "How a pricing rule made the price (JSON, see SalesQuoteLine); null without sales_price:read or without a rule.",
    }),
    taxCodeId: z.string().nullable(),
    taxCode: z.string().nullable(),
    taxRate: z.string().nullable().openapi({
      description:
        "The rate the line kept from its tax code; null: the order's percent.",
    }),
    amount: money,
    promisedDate: day.openapi({
      description: "Its own day; null: the order's.",
    }),
    dueDate: day,
    late: z.boolean(),
    shipped: z.boolean().openapi({
      description: "Nothing more of it ships: all sent, or closed short.",
    }),
    fulfilment: z.enum(SALES_FULFILMENTS),
    closedShortAt: nullableResponseTimestamp,
    closedShortReason: z.string().nullable(),
    note: z.string().nullable(),
    work: z.array(workSchema),
  })
  .openapi("SalesOrderLine");

const address = z
  .object({ id: z.string().nullable(), lines: z.array(z.string()) })
  .nullable();

export const orderSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status,
    customer: named.extend({ number: z.string(), status: z.string() }),
    contact: named
      .extend({ email: z.string().nullable(), phone: z.string().nullable() })
      .nullable(),
    quote: numbered.extend({ revision: z.number() }).nullable(),
    customerPo: z.string().nullable(),
    owner: named.nullable(),
    shipTo: address.openapi({
      description:
        "Where it goes, as printed: copied onto the order when it is confirmed.",
    }),
    billTo: address,
    site: named.nullable().openapi({ description: "Where it ships from." }),
    orderDate: day,
    promisedDate: day,
    terms: z.string().nullable(),
    shippingMethod: z.string().nullable(),
    incoterm: z.string().nullable(),
    carrier: z.string().nullable(),
    customerNotes: z.string().nullable(),
    internalNotes: z.string().nullable(),
    currency: z.string(),
    taxPercent: z.string(),
    subtotal: money,
    tax: money,
    total: money,
    taxes: salesTaxRowsField,
    ...companyTotalFields,
    exchangeRate: z.string().nullable().openapi({
      description:
        "One unit of the order's currency in the company currency, kept when it was made; null for the company currency or no rate.",
    }),
    pricesHidden: z.boolean(),
    needsApproval: z.boolean().openapi({
      description:
        "It costs more than was approved; nothing ships until that is settled.",
    }),
    approval: z
      .object({
        status: z.string(),
        approvers: z.array(named.extend({ decision: z.string().nullable() })),
        task: task.nullable(),
      })
      .nullable(),
    createdBy: named.nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    confirmedBy: named.nullable(),
    confirmedAt: nullableResponseTimestamp,
    closedBy: named.nullable(),
    closedAt: nullableResponseTimestamp,
    cancelledBy: named.nullable(),
    cancelledAt: nullableResponseTimestamp,
    cancelReason: z.string().nullable(),
    emailedAt: nullableResponseTimestamp,
    emailedTo: z.string().nullable(),
    inventoryOn: z.boolean().openapi({
      description: "Whether a shipment also moves stock.",
    }),
    productionOn: z.boolean(),
    purchasingOn: z.boolean(),
    allowedActions: allowedActionsField,
    lines: z.array(orderLineSchema),
    shipments: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        status: z.string(),
        postingDate: day,
        shippingMethod: z.string().nullable(),
        incoterm: z.string().nullable(),
        carrier: z.string().nullable(),
        trackingNumber: z.string().nullable(),
        siteName: z.string().nullable(),
        shippedBy: z.string().nullable(),
      }),
    ),
    invoices: z
      .array(
        numbered.extend({
          status: z.enum(SALES_INVOICE_STATUSES),
          invoiceDate: day,
          dueDate: day,
        }),
      )
      .nullable()
      .openapi({ description: "Null when you may not see invoices." }),
  })
  .openapi("SalesOrder");

export const createdOrderSchema = z
  .object({ id: z.string(), number: z.string() })
  .openapi("CreatedSalesOrder");

export const lineDefaultsSchema = z
  .object({
    description: z.string(),
    customerPartNumber: z.string().nullable(),
    unitCode: z.string(),
    unitPrice: money,
    priceSource: z.string().nullable(),
  })
  .openapi("SalesOrderLineDefaults");

export const confirmCheckSchema = z
  .object({
    problems: z.array(postingProblemSchema),
    approval: z.object({ policyName: z.string() }).nullable().openapi({
      description: "The approval policy that covers this order, if any.",
    }),
  })
  .openapi("SalesOrderConfirmCheck");

export const confirmResultSchema = z
  .object({ outcome: z.enum(["confirmed", "in_approval"]) })
  .openapi("SalesOrderConfirmResult");

export const shipmentResultSchema = z
  .object({ documentId: z.string(), number: z.string() })
  .openapi("SalesOrderShipment");

export const madeSchema = z
  .object({ taskId: z.string(), workOrderId: z.string().nullable() })
  .openapi("SalesOrderLineWork");

export const emailDraftSchema = z
  .object({
    available: z.boolean().openapi({
      description: "Whether this server can send email.",
    }),
    to: z.array(z.string()),
    subject: z.string(),
    message: z.string(),
    emailedAt: nullableResponseTimestamp,
    emailedTo: z.string().nullable(),
  })
  .openapi("SalesOrderEmailDraft");

export const sentEmailSchema = z
  .object({
    sent: z.literal(true),
    replayed: z.boolean().openapi({
      description: "True when the key was used before: nothing went out now.",
    }),
  })
  .openapi("SentSalesOrder");

export const itemDemandSchema = z
  .object({
    total: quantity,
    orders: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        status,
        customerName: z.string(),
        quantity,
        dueDate: day,
        late: z.boolean(),
      }),
    ),
    more: z.number().openapi({ description: "Orders left out of the list." }),
  })
  .openapi("SalesItemDemand");

const companyTotal = z.string().nullable().openapi({
  description:
    "The same sum in the company currency, at the rate each document kept; null when one of them has no rate.",
});
const monthly = z
  .array(
    z.object({
      month: z.string(),
      currency: z.string(),
      total: z.string(),
      companyTotal,
    }),
  )
  .nullable();

const dashboardOrderSchema = z.object({
  id: z.string(),
  number: z.string(),
  status: z.string(),
  customer: z.object({ id: z.string(), name: z.string() }),
  promisedDate: z.string().nullable(),
  createdAt: responseTimestamp,
});

export const salesDashboardSchema = z
  .object({
    today: z.string(),
    counts: z.object({
      toShip: z.number(),
      lateLines: z.number(),
      toInvoice: z.number().nullable().openapi({
        description:
          "Orders with shipped goods no invoice names yet. Null when you may not see invoices.",
      }),
      draft: z.number(),
      inApproval: z.number(),
    }),
    funnel: z.object({
      quotes: z
        .object({
          opportunities: z.number(),
          waiting: z.number(),
          won: z.number(),
          lost: z.number(),
        })
        .nullable()
        .openapi({
          description:
            "Open opportunities and waiting quotes now; won and lost in the months asked for. Null when you may not see quotes.",
        }),
      orders: z.number().openapi({
        description: "Orders confirmed in the months asked for.",
      }),
    }),
    pricesHidden: z.boolean(),
    companyCurrency: z.string(),
    openValue: z
      .array(
        z.object({ currency: z.string(), total: z.string(), companyTotal }),
      )
      .nullable()
      .openapi({
        description:
          "Goods still to ship on open orders, before tax. Null when you may not see sales prices.",
      }),
    months: z.array(z.string()).openapi({
      description: "The months asked for, YYYY-MM, oldest first.",
    }),
    shippedByMonth: monthly,
    invoicedByMonth: monthly,
    lateLines: z.array(
      z.object({
        id: z.string(),
        order: numbered,
        customer: named,
        ownerName: z.string().nullable(),
        item: z.string().nullable(),
        description: z.string(),
        toShipQuantity: quantity,
        unitCode: z.string().nullable(),
        dueDate: z.string(),
      }),
    ),
    moreLateLines: z.boolean(),
    recentOrders: z
      .array(dashboardOrderSchema)
      .openapi({ description: "The newest orders, newest first." }),
    myOrders: z.array(dashboardOrderSchema).openapi({
      description:
        "Orders you own that are not closed or cancelled, soonest promised first.",
    }),
  })
  .openapi("SalesDashboard");
