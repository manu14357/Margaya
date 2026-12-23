import {
  FINISH_SHORT_MODES,
  PRODUCTION_REASON_KINDS,
  START_GATE_MODES,
  WORK_ORDER_OPERATION_STATUSES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField, postingProblemSchema } from "../utils/posting";

const status = z.enum(WORK_ORDER_STATUSES);
const priority = z.enum(WORK_ORDER_PRIORITIES);
const day = z.string().nullable();
const quantity = z
  .string()
  .openapi({ description: "Decimal text, in the item's unit." });
const named = z.object({ id: z.string(), name: z.string() });
const item = z.object({
  id: z.string(),
  number: z.string(),
  revision: z.string(),
  name: z.string(),
  unit: z.string(),
});

const projected = z
  .object({ finish: nullableResponseTimestamp, late: z.boolean() })
  .nullable()
  .openapi({
    description:
      "When the plan finishes it and whether that is after its due date; null when it isn't planned or the Scheduling app is off. Never the order's own date.",
  });

export const orderSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status,
    priority,
    item,
    quantity,
    completedQuantity: quantity,
    scrappedQuantity: quantity,
    receivedQuantity: quantity,
    startDate: day,
    dueDate: day,
    late: z.boolean(),
    projected,
    project: named,
    site: named.nullable(),
    taskId: z.string(),
    reference: z.string().nullable(),
    customerName: z.string().nullable(),
    customerId: z.string().nullable().openapi({
      description: "The customer record behind the name, when there is one.",
    }),
    deadlineType: z.enum(["soft", "hard"]).openapi({
      description: "hard: the due date may not move. soft: it may.",
    }),
    operationCount: z.number(),
    doneOperationCount: z.number(),
    currentOperation: z.string().nullable().openapi({
      description: "The operation that runs now, or the next one to start.",
    }),
    createdAt: responseTimestamp,
  })
  .openapi("WorkOrderSummary");

export const orderListSchema = z
  .object({ orders: z.array(orderSummarySchema), total: z.number() })
  .openapi("WorkOrderList");

export const taskOrderSchema = z
  .object({ order: orderSummarySchema.nullable() })
  .openapi("TaskWorkOrder");

const operationSchema = z
  .object({
    id: z.string(),
    position: z.number(),
    name: z.string(),
    type: z.enum(["process", "assembly", "inspection"]),
    status: z.enum(WORK_ORDER_OPERATION_STATUSES),
    process: named.nullable(),
    workCenter: named.nullable(),
    workCenterText: z.string().nullable(),
    setupMinutes: z.string(),
    runMinutes: z.string(),
    targetQuantity: quantity,
    goodQuantity: quantity,
    scrappedQuantity: quantity,
    reworkedQuantity: quantity,
    assignee: named.nullable(),
    instruction: z.string().nullable(),
    checklist: named.nullable(),
    workInstruction: named
      .extend({
        number: z.string(),
        version: z.number(),
        versionId: z.string(),
      })
      .nullable(),
    instructionRequired: z.boolean(),
    skill: named.nullable(),
    tools: z.array(
      z.object({
        itemId: z.string(),
        number: z.string(),
        name: z.string(),
        quantity: z.string(),
        note: z.string().nullable(),
      }),
    ),
    parameters: z.array(
      z.object({
        key: z.string(),
        value: z.string(),
        unit: z.string().nullable(),
      }),
    ),
    steps: z.array(
      z.object({
        id: z.string(),
        kind: z.enum(["pass_fail", "number", "text", "photo", "list"]),
        label: z.string(),
        help: z.string().nullable(),
        required: z.boolean(),
        min: z.string().nullable(),
        max: z.string().nullable(),
        unit: z.string().nullable(),
        options: z.array(z.string()),
      }),
    ),
    dependsOn: z.array(z.string()),
    reworkOfId: z.string().nullable().openapi({
      description: "The operation whose pieces were sent back.",
    }),
    untouched: z.boolean().openapi({
      description: "Nothing happened here yet, so it can still be removed.",
    }),
    startedAt: nullableResponseTimestamp,
    finishedAt: nullableResponseTimestamp,
    finishedBy: named.nullable(),
    shortReason: z.string().nullable(),
  })
  .openapi("WorkOrderOperation");

const related = z.object({
  id: z.string(),
  number: z.string(),
  status,
  item,
  quantity,
  completedQuantity: quantity,
  dueDate: day,
});

export const orderSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status,
    pausedFrom: z.enum(["released", "in_progress"]).nullable(),
    priority,
    item: item.extend({ decimals: z.number(), tracking: z.string() }),
    quantity,
    scrapAllowance: quantity,
    plannedQuantity: quantity.openapi({
      description: "The quantity with its allowance: pieces to start.",
    }),
    completedQuantity: quantity,
    scrappedQuantity: quantity,
    receivedQuantity: quantity,
    startDate: day,
    dueDate: day,
    late: z.boolean(),
    projected,
    project: named,
    task: z.object({
      id: z.string(),
      key: z.string(),
      title: z.string(),
      status: z.string(),
      projectId: z.string(),
    }),
    site: named.nullable(),
    outputBin: z.object({ id: z.string(), code: z.string() }).nullable(),
    method: z
      .object({
        id: z.string().nullable(),
        version: z.number(),
        copiedAt: nullableResponseTimestamp,
      })
      .nullable(),
    newerMethodVersion: z.number().nullable().openapi({
      description: "The item's active method, when it is not the copied one.",
    }),
    reference: z.string().nullable(),
    customerName: z.string().nullable(),
    customerId: z.string().nullable().openapi({
      description: "The customer record behind the name, when there is one.",
    }),
    deadlineType: z.enum(["soft", "hard"]),
    notes: z.string().nullable(),
    parent: related.nullable(),
    children: z.array(related),
    operations: z.array(operationSchema),
    inventoryOn: z.boolean().openapi({
      description: "Whether material and finished goods also move stock.",
    }),
    allowedActions: allowedActionsField,
    createdBy: named.nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    releasedBy: named.nullable(),
    releasedAt: nullableResponseTimestamp,
    startedAt: nullableResponseTimestamp,
    completedBy: named.nullable(),
    completedAt: nullableResponseTimestamp,
    closedBy: named.nullable(),
    closedAt: nullableResponseTimestamp,
    cancelledBy: named.nullable(),
    cancelledAt: nullableResponseTimestamp,
    cancelReason: z.string().nullable(),
  })
  .openapi("WorkOrder");

export const createdOrderSchema = z
  .object({ id: z.string(), number: z.string(), taskId: z.string() })
  .openapi("CreatedWorkOrder");

export const createdSeriesSchema = z
  .object({ orders: z.array(createdOrderSchema) })
  .openapi("CreatedWorkOrderSeries");

export const madePartsSchema = z
  .object({
    parts: z.array(
      z.object({
        item,
        required: quantity,
        ordered: quantity.openapi({
          description: "Already on orders made for this one.",
        }),
        missing: quantity,
      }),
    ),
  })
  .openapi("WorkOrderMadeParts", {
    description: "Parts this order needs that are made here.",
  });

export const checkResultSchema = z
  .object({ problems: z.array(postingProblemSchema) })
  .openapi("WorkOrderCheck");

export const bulkReleaseSchema = z
  .object({
    results: z.array(
      z.object({
        orderId: z.string(),
        number: z.string().nullable(),
        released: z.boolean(),
        problems: z.array(postingProblemSchema),
        error: z.string().nullable(),
      }),
    ),
  })
  .openapi("ReleasedWorkOrders");

export const operationRefSchema = z
  .object({ id: z.string() })
  .openapi("WorkOrderOperationRef");

export const reasonSchema = z
  .object({
    id: z.string(),
    kind: z.enum(PRODUCTION_REASON_KINDS),
    name: z.string(),
    active: z.boolean(),
    position: z.number(),
  })
  .openapi("ProductionReason");

export const reasonListSchema = z
  .object({ reasons: z.array(reasonSchema) })
  .openapi("ProductionReasonList");

const within = z.enum(["warn", "silent"]);

export const settingsSchema = z
  .object({
    defaultProject: named.nullable(),
    defaultSite: named.nullable(),
    finishShort: z.enum(FINISH_SHORT_MODES),
    startEarly: z.enum(START_GATE_MODES),
    overCompletionTolerancePct: z.string(),
    overCompletionWithin: within,
    overIssueTolerancePct: z.string(),
    overIssueWithin: within,
    autoFinish: z.boolean(),
    requireTrackedScan: z.boolean(),
    requireRecordReview: z.boolean(),
    requireStopReason: z.boolean(),
    backflushScrap: z.boolean(),
    serialTiming: z.enum(["release", "start", "finish"]),
  })
  .openapi("ProductionSettings");

export const statusColumnsSchema = z
  .object({
    projectId: z.string(),
    statuses: z.array(
      z.object({
        status,
        columnId: z.string().nullable().openapi({
          description: "The chosen column; null: the usual one.",
        }),
        usualColumnId: z.string().nullable(),
      }),
    ),
    columns: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        requiresApproval: z.boolean(),
      }),
    ),
  })
  .openapi("ProductionStatusColumns");

const countsSchema = z.object({
  added: z.number().int(),
  changed: z.number().int(),
  removed: z.number().int(),
});

export const savedMethodSchema = z
  .object({
    methodId: z.string(),
    version: z.number().int().openapi({
      description: "The new draft version of the item's method.",
    }),
    operations: countsSchema,
    lines: countsSchema,
  })
  .openapi("SavedWorkOrderMethod");
