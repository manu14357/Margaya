import {
  FINISH_SHORT_MODES,
  PRODUCTION_REASON_KINDS,
  START_GATE_MODES,
  WORK_ORDER_DEADLINE_TYPES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
} from "../database/schema";
import { z } from "../openapi";
import { isValidDateString } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  DEFAULT_LIST_LIMIT,
  MAX_BULK,
  MAX_LIST_LIMIT,
  MAX_NOTES,
  MAX_OPERATIONS,
  MAX_PARAMETERS,
  MAX_REASON,
  MAX_SERIES,
  MAX_STEPS,
  MAX_TEXT,
  MAX_TOOLS,
} from "./limits";

const id = z.string().min(1).max(64);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "A decimal number, zero or more")
  .openapi({ description: "A decimal number as text, for example 12.5." });
const signedDecimal = z
  .string()
  .trim()
  .regex(/^-?\d{1,12}(\.\d{1,6})?$/, "A decimal number");
const day = z
  .string()
  .refine(isValidDateString, { message: "Not a calendar date (YYYY-MM-DD)" })
  .openapi({ description: "A calendar date, YYYY-MM-DD." });
const text = z.string().trim().max(MAX_TEXT).nullable().optional();
const notes = z.string().max(MAX_NOTES).nullable().optional();
const reason = z.string().trim().max(MAX_REASON).nullable().optional();
const idempotencyKey = z.string().min(8).max(200).optional().openapi({
  description:
    "A key of your own per submission: sending the same one again does nothing new and answers with the first result.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const orderParam = workspaceParam.extend({ orderId: z.string() });
export const operationParam = workspaceParam.extend({
  operationId: z.string(),
});
export const taskParam = workspaceParam.extend({ taskId: z.string() });
export const reasonParam = workspaceParam.extend({ reasonId: z.string() });
export const projectParam = workspaceParam.extend({ projectId: z.string() });

// --- list ----------------------------------------------------------------

export const filterFields = {
  q: z.string().trim().max(MAX_TEXT).optional().openapi({
    description: "Number, item, reference or customer.",
  }),
  status: z
    .string()
    .max(200)
    .optional()
    .transform((value) => value?.split(",").filter(Boolean))
    .pipe(z.array(z.enum([...WORK_ORDER_STATUSES, "open", "late"])).optional())
    .openapi({
      description:
        "Statuses, separated by commas. open: not finished yet. late: not finished and past its due date.",
      type: "string",
      example: "open",
    }),
  priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
  itemId: id.optional(),
  customerId: id.optional().openapi({
    description: "Orders for this customer record.",
  }),
  projectId: id.optional(),
  siteId: id.optional(),
  workCenterId: id.optional().openapi({
    description: "Orders with an operation at this work center.",
  }),
  parentId: id.optional().openapi({
    description: "Orders made for this order.",
  }),
  from: day.optional().openapi({ description: "Due on this day or later." }),
  to: day.optional().openapi({ description: "Due on this day or earlier." }),
};

export const listOrdersQuery = z.object({
  ...filterFields,
  sort: z
    .enum([
      "created",
      "number",
      "item",
      "due",
      "start",
      "priority",
      "-created",
      "-number",
      "-item",
      "-due",
      "-start",
      "-priority",
    ])
    .default("-created")
    .openapi({ description: "A field, with - in front for the last first." }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_LIST_LIMIT)
    .default(DEFAULT_LIST_LIMIT),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

// --- create --------------------------------------------------------------

const orderFields = {
  scrapAllowance: decimal.optional().openapi({
    description: "Extra pieces started to allow for loss.",
  }),
  siteId: id.nullable().optional(),
  outputBinId: id.nullable().optional().openapi({
    description: "Where finished goods go; null: the item's usual bin.",
  }),
  startDate: day.nullable().optional(),
  dueDate: day.nullable().optional(),
  priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
  deadlineType: z.enum(WORK_ORDER_DEADLINE_TYPES).optional().openapi({
    description:
      "soft: the due date is a target; hard: the order must be done by it. soft when left out on a new order.",
  }),
  reference: text,
  customerName: text,
  customerId: id.nullable().optional().openapi({
    description:
      "A customer of the workspace behind the name; its name is used unless customerName is given. A typed name that is not the customer's drops the link.",
  }),
  notes,
};

const place = {
  projectId: id.optional().openapi({
    description:
      "Where the order's task goes; the settings' project when left out.",
  }),
  siteId: id.nullable().optional().openapi({
    description: "The settings' site, or the only one, when left out.",
  }),
  assigneeIds: z.array(id).max(50).optional(),
};

export const createOrderBody = z
  .object({
    ...orderFields,
    ...place,
    itemId: id,
    quantity: decimal,
    taskId: id.optional().openapi({
      description:
        "An existing task that becomes the order's card; its project counts.",
    }),
    parentWorkOrderId: id.optional().openapi({
      description: "The order this one makes a part for.",
    }),
    idempotencyKey,
  })
  .openapi("CreateWorkOrderInput");

export const createSeriesBody = z
  .object({
    ...place,
    itemId: id,
    total: decimal.openapi({ description: "Pieces of all orders together." }),
    size: decimal.openapi({
      description: "Pieces per order; the last order takes the rest.",
    }),
    firstDueDate: day.optional(),
    everyDays: z.number().int().min(0).max(365).default(7).openapi({
      description: "Days from one order's due date to the next.",
    }),
    leadDays: z.number().int().min(0).max(365).optional().openapi({
      description: "Start this many days before the due date.",
    }),
    priority: orderFields.priority,
    reference: text,
    customerName: text,
    notes,
    idempotencyKey,
  })
  .openapi("CreateWorkOrderSeriesInput", {
    description: `Makes up to ${MAX_SERIES} orders.`,
  });

export const updateOrderBody = z
  .object({
    ...orderFields,
    quantity: decimal.optional(),
  })
  .openapi("UpdateWorkOrderInput");

export const deleteOrderQuery = z.object({
  task: z.enum(["keep", "trash"]).default("keep").openapi({
    description: "What happens to the order's task.",
  }),
});

export const duplicateBody = z
  .object({
    quantity: decimal.optional(),
    startDate: day.nullable().optional(),
    dueDate: day.nullable().optional(),
    idempotencyKey,
  })
  .openapi("DuplicateWorkOrderInput");

// --- status --------------------------------------------------------------

export const actionBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField, idempotencyKey })
  .openapi("WorkOrderActionInput");

export const pauseBody = z
  .object({
    reasonId: id.nullable().optional().openapi({
      description: 'An active production reason of kind "stop".',
    }),
    note: reason.openapi({ description: "Why, in words." }),
    idempotencyKey,
  })
  .openapi("PauseWorkOrderInput");

export const completeBody = z
  .object({
    quantity: decimal.optional().openapi({
      description:
        "Good pieces to report at the last operation first. Left out: what was reported counts.",
    }),
    shortReason: reason,
    overrideReason: reason.openapi({
      description:
        "Completes although a required instruction is not finished. Needs work_order:update.",
    }),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("CompleteWorkOrderInput");

export const cancelBody = z
  .object({
    reason,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("CancelWorkOrderInput");

export const CHECKED_ACTIONS = [
  "release",
  "complete",
  "close",
  "cancel",
] as const;
export type CheckedAction = (typeof CHECKED_ACTIONS)[number];

export const checkQuery = z.object({
  action: z.enum(CHECKED_ACTIONS).default("release"),
  quantity: decimal.optional(),
});

export const bulkReleaseBody = z
  .object({
    orderIds: z.array(id).min(1).max(MAX_BULK),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("ReleaseWorkOrdersInput");

// --- operations ----------------------------------------------------------

const step = z.object({
  id: id.optional().openapi({
    description: "An existing step; left out for a new one.",
  }),
  kind: z.enum(["pass_fail", "number", "text", "photo", "list"]),
  label: z.string().trim().min(1).max(MAX_TEXT),
  help: z.string().trim().max(2000).nullable().optional(),
  required: z.boolean().optional(),
  min: signedDecimal.nullable().optional(),
  max: signedDecimal.nullable().optional(),
  unit: z.string().trim().max(20).nullable().optional(),
  options: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
});

const operationFields = {
  type: z.enum(["process", "assembly", "inspection"]).optional(),
  processId: id.nullable().optional(),
  workCenterId: id.nullable().optional(),
  workCenterText: text,
  setupMinutes: decimal.optional().openapi({ description: "Once per order" }),
  runMinutes: decimal.optional().openapi({ description: "Per piece" }),
  instruction: z.string().max(20_000).nullable().optional(),
  inspectionChecklistId: id.nullable().optional(),
  workInstructionId: id.nullable().optional().openapi({
    description: "The work instruction it runs with: its published version.",
  }),
  instructionRequired: z.boolean().optional(),
  skillId: id.nullable().optional().openapi({
    description: "The skill everyone who works on it needs (People app).",
  }),
  dependsOn: z.array(id).max(MAX_OPERATIONS).optional().openapi({
    description: "The operations that must be done first.",
  }),
  steps: z.array(step).max(MAX_STEPS).optional().openapi({
    description: "The whole list, in order; a step left out is removed.",
  }),
  tools: z
    .array(
      z.object({
        itemId: id,
        quantity: decimal.optional(),
        note: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .max(MAX_TOOLS)
    .optional()
    .openapi({ description: "The whole list." }),
  parameters: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(100),
        value: z.string().trim().max(500),
        unit: z.string().trim().max(20).nullable().optional(),
      }),
    )
    .max(MAX_PARAMETERS)
    .optional()
    .openapi({ description: "The whole list." }),
};

export const addOperationBody = z
  .object({
    ...operationFields,
    name: z.string().trim().min(1).max(MAX_TEXT),
  })
  .openapi("AddWorkOrderOperationInput");

export const updateOperationBody = z
  .object({
    ...operationFields,
    name: z.string().trim().min(1).max(MAX_TEXT).optional(),
  })
  .openapi("UpdateWorkOrderOperationInput");

export const sortOperationsBody = z
  .object({ ids: z.array(id).min(1).max(MAX_OPERATIONS) })
  .openapi("SortWorkOrderOperationsInput");

export const reworkBody = z
  .object({
    quantity: decimal,
    name: z.string().trim().min(1).max(MAX_TEXT).optional(),
    reasonId: id.nullable().optional(),
    note: reason,
    idempotencyKey,
  })
  .openapi("SendBackWorkOrderInput");

// --- settings ------------------------------------------------------------

const percent = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,3})?$/, "A percentage from 0 to 100")
  .refine((value) => Number(value) <= 100, "A percentage from 0 to 100");
const within = z.enum(["warn", "silent"]);

export const updateSettingsBody = z
  .object({
    defaultProjectId: id.nullable().optional(),
    defaultSiteId: id.nullable().optional(),
    finishShort: z.enum(FINISH_SHORT_MODES).optional(),
    startEarly: z.enum(START_GATE_MODES).optional(),
    overCompletionTolerancePct: percent.optional(),
    overCompletionWithin: within.optional(),
    overIssueTolerancePct: percent.optional(),
    overIssueWithin: within.optional(),
    autoFinish: z.boolean().optional(),
    requireTrackedScan: z.boolean().optional(),
    requireRecordReview: z.boolean().optional(),
    requireStopReason: z.boolean().optional().openapi({
      description:
        "Whoever stops work is asked why. The stop itself never waits for it.",
    }),
    backflushScrap: z.boolean().optional().openapi({
      description:
        "Backflushed material leaves stock for every piece made, scrapped pieces included (on by default). Off: only for the good pieces received.",
    }),
    serialTiming: z.enum(["release", "start", "finish"]).optional().openapi({
      description:
        "When an order of a serial item gets its serial numbers: at release (the default), when work on it starts, or when its pieces are received.",
    }),
  })
  .openapi("UpdateProductionSettingsInput");

export const statusColumnsBody = z
  .object({
    columns: z.partialRecord(z.enum(WORK_ORDER_STATUSES), id.nullable()),
  })
  .openapi("UpdateProductionStatusColumnsInput");

export const reasonsQuery = z.object({
  kind: z.enum(PRODUCTION_REASON_KINDS).optional(),
});

export const createReasonBody = z
  .object({
    kind: z.enum(PRODUCTION_REASON_KINDS),
    name: z.string().trim().min(1).max(100),
  })
  .openapi("CreateProductionReasonInput");

export const updateReasonBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    active: z.boolean().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
  })
  .openapi("UpdateProductionReasonInput");

export const saveMethodBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("SaveWorkOrderMethodInput");
