import {
  WORK_ORDER_COST_KINDS,
  WORK_ORDER_OPERATION_STATUSES,
  WORK_ORDER_QUANTITY_KINDS,
  WORK_ORDER_RECORD_STATUSES,
  WORK_ORDER_STATUSES,
} from "../database/schema";
import { responseTimestamp, z } from "../openapi";
import { RECORD_FIELDS, RECORD_SECTIONS } from "./record-changes";

const decimal = z.string();
const text = z.string();
const nullableText = text.nullable();

export const costRefSchema = z.object({ id: text }).openapi("WorkOrderCostRef");

export const orderCostSchema = z
  .object({
    currency: text.openapi({
      description:
        "The currency of every amount here. Time priced with rates in another currency was converted with the exchange rate of its day, which each cost row keeps.",
    }),
    timePricing: z.enum(["on", "costing_off", "other_currency"]).openapi({
      description:
        "Whether new time gets a cost: the Costing app must be on, and its rates in the order's currency or convertible with an exchange rate (other_currency: no exchange rate for the pair at all).",
    }),
    ratesCurrency: nullableText.openapi({
      description: "The rates' currency, when it isn't the order's; else null.",
    }),
    totals: z.object({
      labour: decimal,
      machine: decimal,
      overhead: decimal,
      material: decimal,
      other: decimal,
      outside: decimal.openapi({
        description:
          "Outside work: each receipt of a supplier's operation at its purchase line's price.",
      }),
      charged: decimal.openapi({ description: "The six kinds together." }),
      received: decimal.openapi({
        description: "Moved to stock with the finished goods.",
      }),
      variance: decimal.openapi({
        description: "What was left over when the order was closed.",
      }),
      writtenOff: decimal,
      inProgress: decimal.openapi({
        description:
          "What is still in the order: charged less received, variance and written off.",
      }),
    }),
    unitCost: decimal.nullable().openapi({
      description: "Charged so far for each good piece; null before the first.",
    }),
    estimate: z
      .object({
        quantity: decimal,
        labour: decimal,
        machine: decimal,
        overhead: decimal,
        material: decimal,
        total: decimal,
        incomplete: z.boolean().openapi({
          description: "Some rate or item cost was missing at the release.",
        }),
        createdAt: responseTimestamp,
      })
      .nullable()
      .openapi({ description: "Kept as it was when the order was released." }),
    operations: z.array(
      z.object({
        id: text,
        name: text,
        status: z.enum(WORK_ORDER_OPERATION_STATUSES),
        plannedMinutes: decimal.nullable(),
        plannedAmount: decimal.nullable(),
        labourSeconds: z.number(),
        machineSeconds: z.number(),
        unpricedSeconds: z.number().openapi({
          description: "Time that is not in the amount: it has no cost yet.",
        }),
        amount: decimal,
      }),
    ),
    materials: z.array(
      z.object({
        itemId: text,
        number: text,
        revision: text,
        name: text,
        unit: text,
        plannedQuantity: decimal.nullable(),
        plannedAmount: decimal.nullable(),
        quantity: decimal.openapi({
          description: "Issued to the order and not returned, priced or not.",
        }),
        unpricedQuantity: decimal.openapi({
          description:
            "The part of it that is not in the amount: it has no cost yet.",
        }),
        amount: decimal,
      }),
    ),
    manual: z.array(
      z.object({
        id: text,
        entryDate: text,
        amount: decimal,
        note: nullableText,
        createdByName: nullableText,
        createdAt: responseTimestamp,
      }),
    ),
    unpriced: z
      .object({
        seconds: z.number(),
        items: z.array(
          z.object({ id: text, number: text, revision: text, name: text }),
        ),
      })
      .openapi({
        description: "Booked time and material that have no cost yet.",
      }),
  })
  .openapi("WorkOrderCost");

const factsSchema = z
  .object({
    order: z.object({
      number: text,
      itemId: text,
      quantity: decimal,
      scrapAllowance: decimal,
      completed: decimal,
      scrapped: decimal,
      received: decimal,
      reference: nullableText,
      customer: nullableText,
      startedAt: nullableText,
      completedAt: nullableText,
    }),
    operations: z.array(
      z.object({
        id: text,
        name: text,
        workCenterId: nullableText,
        status: text,
        target: decimal,
        good: decimal,
        scrapped: decimal,
        reworked: decimal,
        startedAt: nullableText,
        finishedAt: nullableText,
        finishedBy: nullableText,
        shortReason: nullableText,
        time: z.array(
          z.object({
            userId: nullableText,
            kind: text,
            seconds: z.number(),
          }),
        ),
      }),
    ),
    reports: z.array(
      z.object({
        id: text,
        operationId: text,
        kind: z.enum(WORK_ORDER_QUANTITY_KINDS),
        quantity: decimal,
        reason: nullableText,
        lot: nullableText,
        note: nullableText,
        userId: nullableText,
        at: text,
      }),
    ),
    steps: z.array(
      z.object({
        id: text,
        operationId: text,
        label: text,
        unit: nullableText,
        lot: nullableText,
        value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
        file: z.boolean(),
        passed: z.boolean().nullable(),
        note: nullableText,
        userId: nullableText,
        at: nullableText,
      }),
    ),
    inspections: z.array(
      z.object({
        id: text,
        operationId: nullableText,
        name: text,
        status: text,
        outcome: nullableText,
        failed: z.number().int(),
        userId: nullableText,
        at: nullableText,
      }),
    ),
    instructions: z.array(
      z.object({
        id: text,
        operationId: nullableText,
        number: text,
        name: text,
        version: z.number().int(),
        lot: nullableText,
        userId: nullableText,
        finishedAt: nullableText,
        overrideReason: nullableText,
      }),
    ),
    materials: z.array(
      z.object({ itemId: text, lot: nullableText, quantity: decimal }),
    ),
    output: z.array(
      z.object({
        document: text,
        date: nullableText,
        lot: nullableText,
        expiresOn: nullableText,
        quantity: decimal,
      }),
    ),
    names: z
      .object({
        people: z.record(z.string(), text),
        items: z.record(
          z.string(),
          z.object({ number: text, revision: text, name: text, unit: text }),
        ),
        workCenters: z.record(z.string(), text),
      })
      .openapi({ description: "The names of the ids used above." }),
  })
  .openapi("ProductionRecordFacts", {
    description: "What was made, by whom, from what. Never a cost.",
  });

const version = z.object({
  version: z.number().int(),
  status: z.enum(WORK_ORDER_RECORD_STATUSES),
  correctionReason: nullableText,
  createdAt: responseTimestamp,
  createdByName: nullableText,
  reviewedAt: responseTimestamp.nullable(),
  reviewedByName: nullableText,
  confirmedAt: responseTimestamp.nullable(),
  confirmedByName: nullableText,
});

const changes = z.array(
  z
    .object({
      section: z.enum(RECORD_SECTIONS),
      subject: text,
      field: z.enum(RECORD_FIELDS),
      before: nullableText,
      after: nullableText,
    })
    .openapi("ProductionRecordChange"),
);

export const recordListSchema = z
  .object({
    canSave: z.boolean().openapi({
      description:
        "A new version can be saved: the order is completed, and something changed since the newest version.",
    }),
    changed: z.boolean(),
    changes: changes.openapi({
      description: "The newest version against the order as it is now.",
    }),
    facts: factsSchema,
    versions: z.array(version),
  })
  .openapi("ProductionRecordList");

export const recordVersionSchema = version
  .extend({
    facts: factsSchema,
    changes: changes.openapi({
      description: "Against the version before it.",
    }),
  })
  .openapi("ProductionRecordVersion");

export const recordRefSchema = z
  .object({ version: z.number().int() })
  .openapi("ProductionRecordRef");

export const dashboardSchema = z
  .object({
    today: text,
    from: text,
    bucketUnit: z.enum(["day", "week"]),
    buckets: z.array(text).openapi({
      description: "Every day, or the Monday of every week, in the charts.",
    }),
    counts: z.object({
      draft: z.number().int(),
      open: z.number().int().openapi({
        description: "Released, in progress or paused.",
      }),
      running: z.number().int(),
      late: z.number().int(),
      dueSoon: z.number().int().openapi({
        description: "Due today or within 7 days.",
      }),
      toClose: z.number().int().openapi({
        description: "Completed, not closed yet.",
      }),
    }),
    lateOrders: z.array(
      z.object({
        id: text,
        number: text,
        status: z.enum(WORK_ORDER_STATUSES),
        dueDate: text,
        quantity: decimal,
        completed: decimal,
        item: text,
        unit: text,
      }),
    ),
    moreLateOrders: z.boolean(),
    finished: z.array(
      z.object({
        bucket: text,
        onTime: z.number().int(),
        late: z.number().int(),
      }),
    ),
    units: z.array(text).openapi({
      description:
        "The units pieces were reported in, the most used first. Different units are never added.",
    }),
    output: z.array(z.object({ bucket: text, unit: text, quantity: decimal })),
    stopsByReason: z
      .array(
        z.object({
          reason: z.string().nullable(),
          stops: z.number(),
          seconds: z.number(),
        }),
      )
      .openapi({
        description:
          "Stops of operations that began in the period and how long they stood still, until now for one that still does. Null: nobody said why.",
      }),
    scrapByReason: z.array(
      z.object({
        reasonId: nullableText,
        reason: nullableText,
        unit: text,
        quantity: decimal,
      }),
    ),
    hoursByWorkCenter: z.array(
      z.object({
        workCenterId: nullableText,
        name: nullableText,
        labourSeconds: z.number(),
        machineSeconds: z.number(),
      }),
    ),
    moreWorkCenters: z.boolean(),
    costs: z
      .object({
        inProgress: z.array(
          z.object({
            currency: text,
            amount: decimal,
            orders: z.number().int(),
          }),
        ),
        byKind: z.array(
          z.object({
            currency: text,
            kind: z.enum(WORK_ORDER_COST_KINDS),
            amount: decimal,
          }),
        ),
      })
      .nullable()
      .openapi({ description: "Null without cost:read." }),
  })
  .openapi("ProductionDashboard");

export const inProgressSchema = z
  .object({
    orders: z.array(
      z.object({
        id: text,
        number: text,
        status: z.enum(WORK_ORDER_STATUSES),
        item: text,
        itemNumber: text,
        itemRevision: text,
        unit: text,
        quantity: decimal,
        completed: decimal,
        received: decimal,
        dueDate: nullableText,
        currency: text,
        labour: decimal,
        machine: decimal,
        overhead: decimal,
        material: decimal,
        other: decimal,
        outside: decimal,
        movedToStock: decimal,
        inProgress: decimal,
      }),
    ),
    more: z.boolean(),
  })
  .openapi("WorkInProgressList");
