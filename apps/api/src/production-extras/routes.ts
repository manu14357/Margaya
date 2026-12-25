import { idempotent } from "../idempotency/middleware";
import { requireInventoryApp } from "../inventory/platform";
import { createRoute, errorResponse, jsonResponse, z } from "../openapi";
import { requireProductionApp } from "../production/platform";
import { requirePurchasingApp } from "../purchasing/platform";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import {
  acknowledgedWarningsField,
  preflightResponses,
} from "../utils/posting/preflight";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { operationAccess, workOrderAccess } from "../work-order/access";

// Rework routings applied, outside work, operation batches, material
// requests, part scrap, unit conversion and time analysis. Mounted at
// /production next to the floor. No response holds a price or a cost.

const TAGS = ["Production"];
const id = z.string().min(1).max(64);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "A number such as 2 or 0.5");
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE);
const note = z.string().trim().max(1000).nullable().optional();

const workspaceParam = z.object({ workspaceId: z.string() });
const operationParam = workspaceParam.extend({ operationId: z.string() });
const orderParam = workspaceParam.extend({ orderId: z.string() });
const batchParam = workspaceParam.extend({ batchId: z.string() });
const requestParam = workspaceParam.extend({ requestId: z.string() });

const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const ok = z.object({ ok: z.literal(true) }).openapi("ProductionOk");
const denied = (what: string) =>
  errorResponse(
    `Missing ${what}, or an app this needs is off in this workspace`,
  );
const NOT_FOUND = "Unknown record, or one in a project you can't see";

const app = requireProductionApp();
const reads = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ work_order: ["read"] }),
  app,
];
const onOperation = (permission: "read" | "report" | "update") => [
  operationAccess(),
  requireWorkspacePermission({ work_order: [permission] }),
  app,
];
const onOrder = (permission: "read" | "report" | "update") => [
  workOrderAccess(),
  requireWorkspacePermission({ work_order: [permission] }),
  app,
];
const inWorkspace = (
  permissions: Parameters<typeof requireWorkspacePermission>[0],
) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permissions),
  app,
];

// ---- Schemas ----

const outsideSchema = z
  .object({
    id: z.string(),
    operationId: z.string(),
    operationName: z.string(),
    supplierId: z.string(),
    supplierName: z.string(),
    status: z.enum(["ordered", "received", "cancelled"]),
    quantity: z.string(),
    receivedQuantity: z.string(),
    purchaseOrderId: z.string().nullable(),
    purchaseOrderNumber: z.string().nullable(),
    purchaseOrderStatus: z.string().nullable(),
    dueDate: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi("OutsideWork");

const partScrapSchema = z
  .object({
    id: z.string(),
    operationId: z.string().nullable(),
    materialId: z.string(),
    itemNumber: z.string(),
    itemName: z.string(),
    quantity: z.string(),
    reason: z.string().nullable(),
    note: z.string().nullable(),
    reversed: z.boolean(),
    recordedAt: z.string(),
    recordedByName: z.string().nullable(),
  })
  .openapi("PartScrap");

const operationExtrasSchema = z
  .object({
    reworks: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        operations: z.array(z.string()),
      }),
    ),
    newerInstruction: z
      .object({
        instructionId: z.string(),
        name: z.string(),
        currentVersion: z.number().int(),
        versionId: z.string(),
        version: z.number().int(),
      })
      .nullable(),
    processId: z.string().nullable(),
    isOutside: z.boolean(),
    outside: outsideSchema.nullable(),
    batch: z
      .object({ id: z.string(), number: z.string(), status: z.string() })
      .nullable(),
    materials: z.array(
      z.object({
        id: z.string(),
        operationId: z.string().nullable(),
        itemId: z.string(),
        itemNumber: z.string(),
        itemName: z.string(),
        requiredQuantity: z.string(),
        stocked: z.boolean(),
      }),
    ),
    partScraps: z.array(partScrapSchema),
  })
  .openapi("OperationExtras");

const orderExtrasSchema = z
  .object({
    outside: z.array(outsideSchema),
    partScraps: z.array(partScrapSchema),
  })
  .openapi("WorkOrderExtras");

const batchSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status: z.enum(["planned", "running", "done", "cancelled"]),
    note: z.string().nullable(),
    workCenterId: z.string().nullable(),
    workCenterName: z.string().nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
    members: z.array(
      z.object({
        operationId: z.string(),
        operationName: z.string(),
        status: z.string(),
        targetQuantity: z.string(),
        goodQuantity: z.string(),
        workOrderId: z.string(),
        workOrderNumber: z.string(),
        itemNumber: z.string(),
        itemName: z.string(),
      }),
    ),
  })
  .openapi("OperationBatch");
const batchListSchema = z
  .object({ batches: z.array(batchSchema) })
  .openapi("OperationBatchList");

const requestSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status: z.enum(["open", "delivered", "cancelled"]),
    quantity: z.string(),
    deliveredQuantity: z.string().nullable(),
    note: z.string().nullable(),
    cancelReason: z.string().nullable(),
    requestedAt: z.string(),
    requestedBy: z.string().nullable(),
    requestedByName: z.string().nullable(),
    handledAt: z.string().nullable(),
    siteId: z.string(),
    toBinId: z.string().nullable(),
    toBinCode: z.string().nullable(),
    documentId: z.string().nullable(),
    item: z.object({
      id: z.string(),
      number: z.string(),
      name: z.string(),
      unit: z.string(),
      tracking: z.enum(["none", "quantity", "batch", "serial"]),
    }),
    workOrderId: z.string().nullable(),
    workOrderNumber: z.string().nullable(),
    operationId: z.string().nullable(),
    operationName: z.string().nullable(),
    workCenterName: z.string().nullable(),
  })
  .openapi("MaterialRequest");
const requestListSchema = z
  .object({ requests: z.array(requestSchema) })
  .openapi("MaterialRequestList");

const created = z
  .object({ id: z.string(), number: z.string() })
  .openapi("ProductionNumbered");
const documentRef = z
  .object({ documentId: z.string(), number: z.string() })
  .openapi("ProductionStockDocument");

const timeAnalysisSchema = z
  .object({
    operations: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        count: z.number().int(),
        box: z
          .object({
            min: z.number(),
            q1: z.number(),
            median: z.number(),
            q3: z.number(),
            max: z.number(),
          })
          .nullable(),
        plannedTotal: z.number(),
        actualTotal: z.number(),
        orders: z.array(
          z.object({
            workOrderId: z.string(),
            workOrderNumber: z.string(),
            itemNumber: z.string(),
            planned: z.number(),
            actual: z.number(),
            finishedAt: z.string().nullable(),
          }),
        ),
      }),
    ),
  })
  .openapi("OperationTimeAnalysis");

// ---- Operation and order ----

export const operationExtrasRoute = createRoute({
  method: "get",
  operationId: "getOperationExtras",
  path: "/{workspaceId}/operations/{operationId}/extras",
  tags: TAGS,
  summary: "What else applies to an operation",
  description:
    "Rework routings of the order's method that apply, a newer published instruction, outside work, the batch it runs in, the order's materials and its part scrap. Needs work_order:read.",
  middleware: onOperation("read"),
  request: { params: operationParam },
  responses: {
    200: jsonResponse("The operation's extras", operationExtrasSchema),
    403: denied("work_order:read"),
    404: errorResponse(NOT_FOUND),
  },
});

export const orderExtrasRoute = createRoute({
  method: "get",
  operationId: "getWorkOrderExtras",
  path: "/{workspaceId}/orders/{orderId}/extras",
  tags: TAGS,
  summary: "Outside work and part scrap of an order",
  description: "Without prices. Needs work_order:read.",
  middleware: onOrder("read"),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("Outside work and part scrap", orderExtrasSchema),
    403: denied("work_order:read"),
    404: errorResponse(NOT_FOUND),
  },
});

export const acceptInstructionRoute = createRoute({
  method: "post",
  operationId: "acceptNewerInstruction",
  path: "/{workspaceId}/operations/{operationId}/instruction/accept",
  tags: TAGS,
  summary: "Use the newest instruction version",
  description:
    "A running operation keeps the instruction version it started with until someone accepts the newer one. 409 when it has the newest. Needs work_order:update.",
  middleware: [...onOperation("update"), idempotent()],
  request: { params: operationParam },
  responses: {
    200: jsonResponse(
      "The version now used",
      z.object({ version: z.number().int() }),
    ),
    403: denied("work_order:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("Already the newest version"),
  },
});

export const applyReworkRoute = createRoute({
  method: "post",
  operationId: "applyReworkRouting",
  path: "/{workspaceId}/operations/{operationId}/reworks/{reworkId}/apply",
  tags: TAGS,
  summary: "Send pieces through a rework routing",
  description:
    "Adds the routing's operations after this one for that many pieces; the last one counts where the pieces came from. Their time and cost go to the order. Needs work_order:update.",
  middleware: [...onOperation("update"), idempotent()],
  request: {
    params: operationParam.extend({ reworkId: z.string() }),
    body: json(
      z
        .object({ quantity: decimal, reasonId: id.nullable().optional(), note })
        .openapi("ApplyReworkInput"),
    ),
  },
  responses: {
    200: jsonResponse(
      "The last rework operation",
      z.object({ id: z.string() }),
    ),
    400: errorResponse("An invalid field"),
    403: denied("work_order:update"),
    404: errorResponse("Unknown operation or rework routing"),
    409: errorResponse("The operation is finished"),
    422: errorResponse("More pieces than are open"),
  },
});

// ---- Outside work ----

export const sendOutsideRoute = createRoute({
  method: "post",
  operationId: "sendOperationOutside",
  path: "/{workspaceId}/operations/{operationId}/outside",
  tags: TAGS,
  summary: "Send an operation to a supplier",
  description:
    "For an operation of an outside process: writes a draft purchase order with one service line on the order's task, priced from the supplier's process list. The operation leaves the floor queue; receiving the line reports the pieces and finishes it. Needs work_order:update and purchase_order:create, with Purchasing on.",
  middleware: [
    operationAccess(),
    requireWorkspacePermission({
      work_order: ["update"],
      purchase_order: ["create"],
    }),
    app,
    requirePurchasingApp(),
    idempotent(),
  ],
  request: {
    params: operationParam,
    body: json(
      z
        .object({
          supplierId: id,
          quantity: decimal.optional().openapi({
            description: "Left out: the operation's target.",
          }),
          dueDate: day.nullable().optional().openapi({
            description: "Left out: today plus the supplier's lead time.",
          }),
        })
        .openapi("SendOutsideInput"),
    ),
  },
  responses: {
    200: jsonResponse(
      "The outside work and its purchase order",
      z.object({
        id: z.string(),
        purchaseOrderId: z.string(),
        purchaseOrderNumber: z.string(),
      }),
    ),
    400: errorResponse("Not an outside operation, or an invalid field"),
    403: denied("work_order:update and purchase_order:create"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("Already out, or finished"),
    422: preflightResponses[422],
  },
});

export const cancelOutsideRoute = createRoute({
  method: "delete",
  operationId: "cancelOutsideWork",
  path: "/{workspaceId}/operations/{operationId}/outside",
  tags: TAGS,
  summary: "Take an operation back in house",
  description:
    "Refused once pieces came back. The purchase order stays; cancel it in Purchasing. Needs work_order:update.",
  middleware: [...onOperation("update"), idempotent()],
  request: { params: operationParam },
  responses: {
    200: jsonResponse("Taken back", ok),
    403: denied("work_order:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("Pieces already came back"),
  },
});

// ---- Batches ----

export const listBatchesRoute = createRoute({
  method: "get",
  operationId: "listOperationBatches",
  path: "/{workspaceId}/batches",
  tags: TAGS,
  summary: "List operation batches",
  description:
    "Running first, then planned, then the rest; at most 200. Operations of orders in projects you can't see are left out. Needs work_order:read.",
  middleware: reads,
  request: {
    params: workspaceParam,
    query: z.object({
      status: z.enum(["planned", "running", "done", "cancelled"]).optional(),
    }),
  },
  responses: {
    200: jsonResponse("The batches", batchListSchema),
    403: denied("work_order:read"),
  },
});

export const createBatchRoute = createRoute({
  method: "post",
  operationId: "createOperationBatch",
  path: "/{workspaceId}/batches",
  tags: TAGS,
  summary: "Plan a batch",
  description:
    "Groups the same operation (one process) of 2 to 50 orders on the floor, to run together. Needs work_order:update.",
  middleware: [...inWorkspace({ work_order: ["update"] }), idempotent()],
  request: {
    params: workspaceParam,
    body: json(
      z
        .object({ operationIds: z.array(id).min(2).max(50), note })
        .openapi("CreateOperationBatchInput"),
    ),
  },
  responses: {
    200: jsonResponse("The batch", created),
    400: errorResponse("Different operations, or an invalid field"),
    403: denied("work_order:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("An operation is finished or already in a batch"),
  },
});

export const startBatchRoute = createRoute({
  method: "post",
  operationId: "startOperationBatch",
  path: "/{workspaceId}/batches/{batchId}/start",
  tags: TAGS,
  summary: "Start a batch",
  description:
    "Starts every operation of the batch; your other running timer stops. The same checks as a start on the floor run for every order. Needs work_order:report.",
  middleware: [...inWorkspace({ work_order: ["report"] }), idempotent()],
  request: {
    params: batchParam,
    body: json(
      z
        .object({ acknowledgedWarnings: acknowledgedWarningsField })
        .openapi("StartOperationBatchInput"),
    ),
  },
  responses: {
    200: jsonResponse("Started", ok),
    403: denied("work_order:report"),
    404: errorResponse(NOT_FOUND),
    ...preflightResponses,
  },
});

export const finishBatchRoute = createRoute({
  method: "post",
  operationId: "finishOperationBatch",
  path: "/{workspaceId}/batches/{batchId}/finish",
  tags: TAGS,
  summary: "Report and finish a batch",
  description:
    "Reports each order's pieces, splits the batch's time over the orders by the pieces each made, and finishes every operation. All or nothing. Needs work_order:report.",
  middleware: [...inWorkspace({ work_order: ["report"] }), idempotent()],
  request: {
    params: batchParam,
    body: json(
      z
        .object({
          reports: z
            .array(
              z.object({
                operationId: id,
                good: decimal,
                scrap: decimal.optional(),
                reasonId: id.nullable().optional(),
              }),
            )
            .max(50),
          shortReason: z.string().trim().max(500).nullable().optional(),
          acknowledgedWarnings: acknowledgedWarningsField,
        })
        .openapi("FinishOperationBatchInput"),
    ),
  },
  responses: {
    200: jsonResponse("Finished", ok),
    400: errorResponse("An invalid field"),
    403: denied("work_order:report"),
    404: errorResponse(NOT_FOUND),
    ...preflightResponses,
  },
});

export const cancelBatchRoute = createRoute({
  method: "post",
  operationId: "cancelOperationBatch",
  path: "/{workspaceId}/batches/{batchId}/cancel",
  tags: TAGS,
  summary: "Cancel a batch",
  description:
    "Its operations stay as they are and can be run one by one; the time since a running batch started is not booked. Needs work_order:update.",
  middleware: [...inWorkspace({ work_order: ["update"] }), idempotent()],
  request: { params: batchParam },
  responses: {
    200: jsonResponse("Cancelled", ok),
    403: denied("work_order:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("Already finished"),
  },
});

// ---- Material requests ----

export const listRequestsRoute = createRoute({
  method: "get",
  operationId: "listMaterialRequests",
  path: "/{workspaceId}/material-requests",
  tags: TAGS,
  summary: "List material requests",
  description:
    "The warehouse's queue (status open) or an order's or operation's requests. Requests of orders in projects you can't see are left out. Needs work_order:read or stock:read.",
  middleware: [workspaceAccess.fromParam(), app],
  request: {
    params: workspaceParam,
    query: z.object({
      status: z.enum(["open", "delivered", "cancelled"]).optional(),
      workOrderId: id.optional(),
      operationId: id.optional(),
    }),
  },
  responses: {
    200: jsonResponse("The requests", requestListSchema),
    403: denied("work_order:read or stock:read"),
  },
});

export const createRequestRoute = createRoute({
  method: "post",
  operationId: "requestMaterial",
  path: "/{workspaceId}/operations/{operationId}/material-requests",
  tags: TAGS,
  summary: "Ask the warehouse for material",
  description:
    "Goes to the warehouse's queue. Left out, the place is the staging location of the operation's work center. Needs work_order:report and the Inventory app.",
  middleware: [...onOperation("report"), requireInventoryApp(), idempotent()],
  request: {
    params: operationParam,
    body: json(
      z
        .object({
          itemId: id,
          quantity: decimal,
          toBinId: id.nullable().optional(),
          note,
        })
        .openapi("RequestMaterialInput"),
    ),
  },
  responses: {
    200: jsonResponse("The request", created),
    400: errorResponse("An invalid field"),
    403: denied("work_order:report"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("The order is not on the floor"),
    422: errorResponse("The order has no site"),
  },
});

export const deliverRequestRoute = createRoute({
  method: "post",
  operationId: "deliverMaterialRequest",
  path: "/{workspaceId}/material-requests/{requestId}/deliver",
  tags: TAGS,
  summary: "Deliver a material request",
  description:
    "Posts one transfer from the bin it is taken from to the line, and marks the request delivered. Needs stock:move and the Inventory app.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ stock: ["move"] }),
    app,
    requireInventoryApp(),
    idempotent(),
  ],
  request: {
    params: requestParam,
    body: json(
      z
        .object({
          fromBinId: id.nullable(),
          toBinId: id.nullable().optional(),
          quantity: decimal.optional(),
          lots: z
            .array(
              z.object({
                lotId: id.nullable().optional(),
                number: z.string().trim().max(100).nullable().optional(),
                quantity: decimal,
              }),
            )
            .max(200)
            .optional(),
          acknowledgedWarnings: acknowledgedWarningsField,
        })
        .openapi("DeliverMaterialRequestInput"),
    ),
  },
  responses: {
    200: jsonResponse("The transfer", documentRef),
    400: errorResponse("An invalid field"),
    403: denied("stock:move"),
    404: errorResponse(NOT_FOUND),
    ...preflightResponses,
  },
});

export const cancelRequestRoute = createRoute({
  method: "post",
  operationId: "cancelMaterialRequest",
  path: "/{workspaceId}/material-requests/{requestId}/cancel",
  tags: TAGS,
  summary: "Cancel a material request",
  description:
    "Who asked (with work_order:report) or the warehouse (stock:move) closes an open request.",
  middleware: [workspaceAccess.fromParam(), app, idempotent()],
  request: {
    params: requestParam,
    body: json(
      z.object({ reason: note }).openapi("CancelMaterialRequestInput"),
    ),
  },
  responses: {
    200: jsonResponse("Cancelled", ok),
    403: denied("work_order:report or stock:move"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("Already handled"),
  },
});

// ---- Part scrap and units ----

export const scrapPartsRoute = createRoute({
  method: "post",
  operationId: "scrapParts",
  path: "/{workspaceId}/operations/{operationId}/part-scrap",
  tags: TAGS,
  summary: "Scrap parts at an operation",
  description:
    "Components spoiled at this operation: the order then needs that much more of the material. A reason or a note is required. Needs work_order:report.",
  middleware: [...onOperation("report"), idempotent()],
  request: {
    params: operationParam,
    body: json(
      z
        .object({
          materialId: id,
          quantity: decimal,
          reasonId: id.nullable().optional(),
          note,
        })
        .openapi("ScrapPartsInput"),
    ),
  },
  responses: {
    200: jsonResponse("The record", z.object({ id: z.string() })),
    400: errorResponse("An invalid field, or no reason"),
    403: denied("work_order:report"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("The order is not on the floor"),
  },
});

export const reversePartScrapRoute = createRoute({
  method: "post",
  operationId: "reversePartScrap",
  path: "/{workspaceId}/orders/{orderId}/part-scrap/{scrapId}/reverse",
  tags: TAGS,
  summary: "Take back a part scrap",
  description:
    "An opposite record; the order needs less again. Needs work_order:update.",
  middleware: [...onOrder("update"), idempotent()],
  request: { params: orderParam.extend({ scrapId: z.string() }) },
  responses: {
    200: jsonResponse("Taken back", ok),
    403: denied("work_order:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("Already taken back"),
  },
});

export const convertUnitRoute = createRoute({
  method: "post",
  operationId: "convertUnit",
  path: "/{workspaceId}/units/{lotId}/convert",
  tags: TAGS,
  summary: "Turn a unit into another item",
  description:
    "A serial unit in stock becomes a unit of another serial item with the same number, by one adjustment; the genealogy links the two. Like any adjustment it needs a reason, or a note in a workspace without reasons. Needs work_order:update and stock:adjust, with Inventory on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ work_order: ["update"], stock: ["adjust"] }),
    app,
    requireInventoryApp(),
    idempotent(),
  ],
  request: {
    params: workspaceParam.extend({ lotId: z.string() }),
    body: json(
      z
        .object({
          toItemId: id,
          reasonId: id.nullable().optional(),
          note,
          acknowledgedWarnings: acknowledgedWarningsField,
        })
        .openapi("ConvertUnitInput"),
    ),
  },
  responses: {
    200: jsonResponse(
      "The new unit and the adjustment",
      z.object({
        lotId: z.string(),
        documentId: z.string(),
        number: z.string(),
      }),
    ),
    400: errorResponse("Not a serial unit, or an invalid field"),
    403: denied("work_order:update and stock:adjust"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("The unit is not in stock"),
    422: preflightResponses[422],
  },
});

// ---- Time analysis ----

export const timeAnalysisRoute = createRoute({
  method: "get",
  operationId: "getOperationTimeAnalysis",
  path: "/{workspaceId}/analysis/time",
  tags: TAGS,
  summary: "Planned against actual time per operation",
  description:
    "Finished operations of the last days (default 90), grouped by process, else by name: the spread of actual minutes (setup and labour timers) and planned against actual per order. Minutes only, no people or costs. Needs work_order:read.",
  middleware: reads,
  request: {
    params: workspaceParam,
    query: z.object({
      itemId: id.optional(),
      days: z.coerce.number().int().min(1).max(730).default(90),
    }),
  },
  responses: {
    200: jsonResponse("Time per operation", timeAnalysisSchema),
    403: denied("work_order:read"),
  },
});
