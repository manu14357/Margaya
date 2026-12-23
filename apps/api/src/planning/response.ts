import {
  PLANNED_ORDER_KINDS,
  PLANNED_ORDER_STATUSES,
  PLANNING_ACTION_KINDS,
  PLANNING_ACTION_STATUSES,
  PLANNING_POLICIES,
  PLANNING_RUN_STATUSES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

// What the Planning screens read. Quantities are decimal strings in the
// item's unit; days are YYYY-MM-DD in the workspace's time zone. No price,
// cost or person's pay anywhere. Names of orders the caller may not open
// come back blank.

const day = z.string().openapi({ format: "date" });
const amount = z.string().openapi({ example: "40" });
const named = z.object({ id: z.string(), name: z.string() });
const itemRef = z.object({
  id: z.string(),
  number: z.string(),
  revision: z.string(),
  name: z.string(),
  unit: z.string(),
});
const weekRef = z.object({ week: day, number: z.number().int() });

export const reasonSchema = z
  .object({
    code: z.string().openapi({
      description:
        "short, not_needed, needed_earlier, needed_later, firm or fenced. The screen words it from params.",
    }),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  })
  .openapi("PlanningReason");

export const settingsSchema = z
  .object({
    horizonWeeks: z
      .number()
      .int()
      .openapi({ description: "Weeks a run looks ahead." }),
    defaultLeadTimeDays: z.number().int().openapi({
      description: "Lead time of an item that has none of its own.",
    }),
    timeFenceDays: z.number().int().openapi({
      description: "Planned orders due this soon are kept as they are.",
    }),
    toleranceDays: z.number().int().openapi({
      description: "An open order this close to its need is not moved.",
    }),
    nightlyRun: z
      .boolean()
      .openapi({ description: "Run planning every night." }),
  })
  .openapi("PlanningSettings");

export const itemPlanningSchema = z
  .object({
    itemId: z.string(),
    siteId: z.string(),
    policy: z.enum(PLANNING_POLICIES),
    safetyStock: amount.nullable(),
    minOrderQuantity: amount.nullable(),
    orderMultiple: amount.nullable(),
    periodWeeks: z.number().int().nullable(),
    timeFenceDays: z.number().int().nullable(),
    reorderPoint: amount
      .nullable()
      .openapi({ description: "Inventory's minimum." }),
    maxQuantity: amount.nullable(),
    reorderQuantity: amount.nullable(),
    leadTimeDays: z.number().int().nullable(),
  })
  .openapi("ItemPlanning");

export const runSchema = z
  .object({
    id: z.string(),
    status: z.enum(PLANNING_RUN_STATUSES),
    trigger: z.enum(["person", "nightly"]),
    items: z.number().int(),
    plannedOrders: z.number().int(),
    actions: z.number().int(),
    error: z.string().nullable(),
    startedBy: named.nullable(),
    startedAt: responseTimestamp,
    finishedAt: nullableResponseTimestamp,
  })
  .openapi("PlanningRun");

export const runsSchema = z
  .object({
    running: z.boolean(),
    lastRun: runSchema
      .nullable()
      .openapi({ description: "The newest run that saved." }),
    runs: z.array(runSchema),
  })
  .openapi("PlanningRuns");

const targetSchema = z.object({
  type: z.enum(["planned_order", "work_order", "purchase_order"]),
  id: z.string(),
  number: z.string().nullable(),
  status: z.string(),
});

export const actionSchema = z
  .object({
    id: z.string(),
    kind: z.enum(PLANNING_ACTION_KINDS),
    status: z.enum(PLANNING_ACTION_STATUSES),
    item: itemRef,
    site: named,
    quantity: amount.nullable(),
    currentDate: day.nullable(),
    suggestedDate: day.nullable(),
    latestOrderDate: day.nullable(),
    supplier: named.nullable(),
    reason: reasonSchema.nullable(),
    target: targetSchema.nullable(),
    appliable: z.boolean().openapi({
      description: "Apply can do it here; otherwise change the order itself.",
    }),
    decidedAt: nullableResponseTimestamp,
  })
  .openapi("PlanningAction");

export const actionsSchema = z
  .object({
    actions: z.array(actionSchema),
    more: z.boolean(),
    counts: z.object({
      open: z.number().int(),
      dismissed: z.number().int(),
      applied: z.number().int(),
    }),
  })
  .openapi("PlanningActions");

const orderRef = z.object({
  type: z.enum(["work_order", "purchase_order"]),
  id: z.string(),
  number: z.string(),
});

export const applyResultSchema = z
  .object({
    results: z.array(
      z.object({
        id: z.string(),
        outcome: z.enum(["applied", "skipped", "failed"]),
        message: z.string().nullable(),
        order: orderRef.nullable(),
      }),
    ),
  })
  .openapi("PlanningApplyResult");

export const decideResultSchema = z
  .object({ changed: z.number().int() })
  .openapi("PlanningDecideResult");

export const plannedOrderSchema = z
  .object({
    id: z.string(),
    kind: z.enum(PLANNED_ORDER_KINDS),
    status: z.enum(PLANNED_ORDER_STATUSES),
    item: itemRef,
    site: named,
    quantity: amount,
    dueDate: day,
    releaseDate: day.openapi({
      description: "The latest day to order or start it.",
    }),
    supplier: named.nullable(),
    reason: reasonSchema.nullable(),
    order: orderRef
      .nullable()
      .openapi({ description: "The real order it became." }),
    firmedAt: nullableResponseTimestamp,
  })
  .openapi("PlannedOrder");

export const plannedOrdersSchema = z
  .object({ plannedOrders: z.array(plannedOrderSchema), more: z.boolean() })
  .openapi("PlannedOrders");

export const convertResultSchema = z
  .object({
    results: z.array(
      z.object({
        id: z.string(),
        outcome: z.enum(["converted", "skipped", "failed"]),
        message: z.string().nullable(),
        order: orderRef.nullable(),
      }),
    ),
  })
  .openapi("PlannedOrderConvertResult");

export const gridSchema = z
  .object({
    today: day,
    weeks: z.array(weekRef),
    rows: z.array(
      z.object({
        item: itemRef,
        site: named,
        level: z
          .number()
          .int()
          .openapi({ description: "0 for what nothing uses." }),
        onHand: amount,
        safetyStock: amount,
        shortWeek: day.nullable(),
        latestOrderDate: day.nullable(),
        cells: z.array(
          z.object({
            week: day,
            demand: amount,
            supply: amount,
            planned: amount,
            projected: amount,
          }),
        ),
      }),
    ),
    more: z.boolean(),
  })
  .openapi("PlanningGrid");

const cellSource = z.object({
  type: z.string(),
  id: z.string().nullable(),
  label: z.string(),
  draft: z.boolean().optional().openapi({
    description: "A draft order, counted as supply before it is released.",
  }),
  day,
  quantity: amount,
});

export const cellSchema = z
  .object({
    week: day,
    number: z.number().int(),
    projected: amount.nullable(),
    demand: z.array(cellSource),
    supply: z.array(cellSource),
    planned: z.array(
      z.object({
        id: z.string().nullable(),
        kind: z.enum(PLANNED_ORDER_KINDS),
        dueDate: day,
        releaseDate: day,
        quantity: amount,
      }),
    ),
  })
  .openapi("PlanningGridCell");

export const forecastSchema = z
  .object({
    weeks: z.array(weekRef),
    rows: z.array(
      z.object({
        item: itemRef,
        site: named,
        cells: z.array(
          z.object({
            week: day,
            quantity: amount.nullable(),
            consumed: amount.nullable().openapi({
              description: "What sales orders of that week used up.",
            }),
          }),
        ),
      }),
    ),
    more: z.boolean(),
  })
  .openapi("DemandForecast");

export const forecastImportSchema = z
  .object({
    imported: z.number().int(),
    problems: z.array(
      z.object({
        line: z.number().int(),
        code: z.enum([
          "item_unknown",
          "site_unknown",
          "week_invalid",
          "quantity_invalid",
        ]),
        value: z.string(),
      }),
    ),
  })
  .openapi("DemandForecastImport");

const buildStep = z.object({
  item: z.object({
    id: z.string(),
    number: z.string(),
    revision: z.string(),
    name: z.string(),
    unit: z.string(),
  }),
  level: z.number().int(),
  quantity: amount,
  start: day,
  due: day,
  late: z.boolean(),
});

export const buildSchema = z
  .object({
    siteId: z.string().nullable(),
    today: day,
    buildable: amount.nullable().openapi({
      description:
        "Buildable from parts in stock now; null without a parts list.",
    }),
    parts: z.array(
      z.object({
        item: itemRef,
        perUnit: amount,
        available: amount,
        limiting: z.boolean(),
      }),
    ),
    cumulativeLeadDays: z.number().int(),
    make: z
      .array(buildStep)
      .openapi({ description: "Sub-assemblies to make, in order." }),
    buy: z
      .array(buildStep)
      .openapi({ description: "Bought parts that are short." }),
  })
  .openapi("PlanningBuild");

export const deliverySchema = z
  .object({
    itemId: z.string(),
    siteId: z.string(),
    today: day,
    quantity: amount,
    requestedDate: day.nullable(),
    date: day
      .nullable()
      .openapi({ description: "The earliest day it could leave." }),
    source: z.enum(["stock", "lead_time", "capacity", "unknown"]),
    fits: z.boolean().nullable(),
    leadTimeDays: z.number().int(),
    capacityDate: day.nullable(),
    suggestedLeadDays: z.number().int(),
    weeks: z.array(
      z.object({
        week: day,
        number: z.number().int(),
        projected: amount,
        available: amount.openapi({
          description: "Available to promise from that week on.",
        }),
      }),
    ),
  })
  .openapi("DeliveryCheck");

export const outboundSchema = z
  .object({
    today: day,
    until: day,
    lines: z.array(
      z.object({
        lineId: z.string(),
        order: z.object({ id: z.string(), number: z.string() }),
        customer: z.string(),
        site: named.nullable(),
        item: z
          .object({
            id: z.string(),
            number: z.string(),
            name: z.string(),
            unit: z.string(),
          })
          .nullable(),
        description: z.string(),
        quantity: amount,
        available: amount.nullable(),
        promisedDate: day.nullable(),
        late: z.boolean(),
        state: z.enum(["ready", "short", "making"]),
        workOrder: z
          .object({
            id: z.string(),
            number: z.string(),
            status: z.string(),
            dueDate: day.nullable(),
          })
          .nullable(),
      }),
    ),
    more: z.boolean(),
  })
  .openapi("OutboundSchedule");
