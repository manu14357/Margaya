import { documentInForceSchema } from "../controlled-document/response";
import {
  LOT_STATUSES,
  TIME_ENTRY_WORK_KINDS,
  WORK_ORDER_OPERATION_STATUSES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_QUANTITY_KINDS,
  WORK_ORDER_STATUSES,
  WORK_ORDER_UNIT_STATUSES,
} from "../database/schema";
import { machineNowSchema } from "../machine-signal/response";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { recordFileSchema } from "../record-file/response";
import { postingProblemSchema } from "../utils/posting";

// No cost, rate or price in any answer here.

const named = z.object({ id: z.string(), name: z.string() });
const quantity = z
  .string()
  .openapi({ description: "Decimal text, in the item's unit." });

const serverTime = responseTimestamp.openapi({
  description:
    "The server's clock, so that a device can date what it does while offline.",
});

const runningSchema = z
  .object({
    id: z.string(),
    kind: z.enum(TIME_ENTRY_WORK_KINDS),
    user: named.nullable().openapi({
      description: "Null: the machine, or someone who left.",
    }),
    mine: z.boolean(),
    startedAt: responseTimestamp,
  })
  .openapi("FloorTimer");

export const floorCardSchema = z
  .object({
    id: z.string().openapi({ description: "The operation." }),
    name: z.string(),
    status: z.enum(WORK_ORDER_OPERATION_STATUSES),
    rework: z.boolean(),
    workCenter: named.nullable(),
    workCenterText: z.string().nullable(),
    process: named.nullable(),
    inBatch: z.boolean().openapi({
      description: "Whether it is in a batch; it can't join another one.",
    }),
    ranked: z.boolean().openapi({
      description: "Whether someone set its place in the queue.",
    }),
    assignee: named.nullable(),
    order: z.object({
      id: z.string(),
      number: z.string(),
      status: z.enum(WORK_ORDER_STATUSES),
      priority: z.enum(WORK_ORDER_PRIORITIES),
      dueDate: z.string().nullable(),
      late: z.boolean(),
      customerName: z.string().nullable(),
    }),
    item: z.object({
      id: z.string(),
      number: z.string(),
      revision: z.string(),
      name: z.string(),
      unit: z.string(),
      picture: z
        .object({
          fileId: z.string(),
          source: z.enum(["thumbnail", "model"]),
        })
        .nullable()
        .optional()
        .openapi({
          description:
            "The item's picture: the record file itself for a chosen thumbnail, else its /poster.",
        }),
    }),
    project: named,
    targetQuantity: quantity,
    goodQuantity: quantity,
    scrappedQuantity: quantity,
    plannedMinutes: z.number().openapi({
      description: "Setup and work it is planned to take, in minutes.",
    }),
    running: z.array(runningSchema),
  })
  .openapi("FloorCard");

export const queueSchema = z
  .object({ cards: z.array(floorCardSchema), total: z.number() })
  .openapi("FloorQueue");

export const mineSchema = z
  .object({
    running: z.array(floorCardSchema).openapi({
      description: "Where one of the caller's timers runs now.",
    }),
    assigned: z.array(floorCardSchema),
    recent: z.array(floorCardSchema).openapi({
      description: "Where the caller worked or reported in the last 14 days.",
    }),
    todaySeconds: z.number().openapi({
      description: "The caller's production time today, running timers too.",
    }),
    stationToday: z
      .object({ id: z.string(), name: z.string() })
      .nullable()
      .openapi({
        description:
          "The work center the staffing plan puts the caller at today; null when unplanned.",
      }),
    serverTime,
  })
  .openapi("FloorMyWork");

export const floorWorkCenterListSchema = z
  .object({
    workCenters: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        site: named.nullable(),
        down: z.boolean(),
        maintained: z.boolean().openapi({
          description: "Planned maintenance is being done on it now.",
        }),
        ready: z.number(),
        running: z.number(),
        waiting: z.number(),
        machine: machineNowSchema.openapi({
          description: "What its machine says; null without one that does.",
        }),
      }),
    ),
    unassigned: z.number().openapi({
      description: "Open operations without a work center.",
    }),
  })
  .openapi("FloorWorkCenterList");

const unitSchema = z.object({
  lotId: z.string(),
  number: z.string(),
  position: z.number(),
  status: z.enum(WORK_ORDER_UNIT_STATUSES),
  lotStatus: z.enum(LOT_STATUSES),
  good: z.boolean().openapi({ description: "Reported good here." }),
});

const operationRefSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(WORK_ORDER_OPERATION_STATUSES),
  workCenter: named.nullable(),
});

const stopSchema = z
  .object({
    id: z.string(),
    operation: named,
    workCenter: named.nullable(),
    stoppedBy: named.nullable(),
    stoppedAt: responseTimestamp,
    resumedAt: nullableResponseTimestamp.openapi({
      description: "When work went on or was finished; null: still stopped.",
    }),
    reasonId: z.string().nullable(),
    reason: z.string().nullable().openapi({
      description: "As it was called then; null: nobody said why.",
    }),
    note: z.string().nullable(),
    canExplain: z.boolean(),
  })
  .openapi("OperationStop");

export const stopListSchema = z
  .object({
    stops: z.array(stopSchema),
    more: z.boolean().openapi({ description: "There are older ones." }),
  })
  .openapi("OperationStopList");

export const pausedSchema = z
  .object({
    status: z.enum(WORK_ORDER_OPERATION_STATUSES),
    stopId: z.string().nullable().openapi({
      description:
        "The stop this made, to say why; null while someone else, or the machine, works on.",
    }),
  })
  .openapi("PausedOperation");

export const explainedSchema = z
  .object({ stopId: z.string().nullable() })
  .openapi("ExplainedStop");

export const floorOperationSchema = floorCardSchema
  .extend({
    taskId: z.string(),
    itemTracking: z.string(),
    itemDecimals: z.number(),
    orderQuantity: quantity,
    orderNotes: z.string().nullable(),
    reworkedQuantity: quantity,
    shortQuantity: quantity.openapi({
      description: "Pieces it lacks to finish without giving a reason.",
    }),
    instruction: z.string().nullable(),
    workInstruction: named
      .extend({ required: z.boolean(), version: z.number() })
      .nullable(),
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
        answers: z
          .array(
            z.object({
              lotId: z.string().nullable(),
              value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
              fileId: z.string().nullable(),
              passed: z.boolean().nullable(),
              note: z.string().nullable(),
              recordedBy: named.nullable(),
              recordedAt: responseTimestamp,
            }),
          )
          .openapi({ description: "The newest answer of each unit." }),
      }),
    ),
    inspection: z
      .object({
        id: z.string(),
        name: z.string(),
        run: z
          .object({
            id: z.string(),
            status: z.string(),
            outcome: z.string().nullable(),
          })
          .nullable(),
      })
      .nullable()
      .openapi({ description: "Its checklist and newest inspection." }),
    inspectionLot: z
      .object({
        id: z.string(),
        number: z.string(),
        status: z.string(),
        sampleSize: z.number(),
        proposedResult: z.string().nullable(),
      })
      .nullable()
      .openapi({
        description:
          "Its inspection lot from a Quality inspection plan, while it has one.",
      }),
    documents: z.array(documentInForceSchema).openapi({
      description:
        "The controlled documents in force for the operation, its item and its work instruction. Empty without controlled_document:read or while the Quality app is off.",
    }),
    units: z.array(unitSchema),
    reports: z.array(
      z.object({
        id: z.string(),
        kind: z.enum(WORK_ORDER_QUANTITY_KINDS),
        quantity,
        reason: z.string().nullable(),
        lotNumber: z.string().nullable(),
        note: z.string().nullable(),
        recordedBy: named.nullable(),
        recordedAt: responseTimestamp,
        reversesId: z.string().nullable(),
        reversed: z.boolean(),
        canReverse: z.boolean(),
      }),
    ),
    reasons: z.object({
      scrap: z.array(named),
      rework: z.array(named),
      stop: z.array(named),
    }),
    stop: stopSchema.nullable().openapi({
      description: "The stop it is in now; null while work goes on.",
    }),
    stopReasonRequired: z.boolean(),
    mySeconds: z.number().openapi({
      description: "The caller's time here, the running timer too.",
    }),
    totalSeconds: z.number(),
    machineSeconds: z.number(),
    before: z.array(operationRefSchema),
    after: z.array(operationRefSchema),
    startedAt: nullableResponseTimestamp,
    finishedAt: nullableResponseTimestamp,
    finishedBy: named.nullable(),
    shortReason: z.string().nullable(),
    startProblems: z.array(postingProblemSchema).openapi({
      description: "What keeps a timer from starting here now.",
    }),
    finishProblems: z.array(postingProblemSchema).openapi({
      description: "What is missing to finish it now.",
    }),
    canReport: z.boolean(),
    canOverride: z.boolean(),
    serverTime,
  })
  .openapi("FloorOperation");

export const startedSchema = z
  .object({ timeEntryId: z.string() })
  .openapi("StartedOperation");

export const reportedSchema = z
  .object({
    ids: z.array(z.string()),
    status: z.enum(WORK_ORDER_OPERATION_STATUSES),
    goodQuantity: quantity,
    scrappedQuantity: quantity,
    reworkedQuantity: quantity,
  })
  .openapi("ReportedQuantity");

export const earlierWorkSchema = z
  .object({
    timeEntryId: z.string(),
    reportIds: z.array(z.string()),
    status: z.enum(WORK_ORDER_OPERATION_STATUSES),
    orderStatus: z.enum(WORK_ORDER_STATUSES),
    goodQuantity: quantity,
    scrappedQuantity: quantity,
  })
  .openapi("EarlierWork");

export const reversedSchema = z
  .object({ id: z.string() })
  .openapi("ReversedQuantity");

export const finishedSchema = z
  .object({
    status: z.enum(WORK_ORDER_OPERATION_STATUSES),
    orderStatus: z.enum(WORK_ORDER_STATUSES),
    next: z.array(operationRefSchema).openapi({
      description: "The operations that wait for this one.",
    }),
  })
  .openapi("FinishedOperation");

export const stepAnsweredSchema = z
  .object({ id: z.string(), passed: z.boolean().nullable() })
  .openapi("AnsweredStep");

export const machineDownSchema = z
  .object({
    workCenterId: z.string(),
    down: z.literal(true),
    alreadyDown: z.boolean().openapi({
      description: "It was down already; nothing new was raised.",
    }),
  })
  .openapi("MachineMarkedDown");

export const shiftEndedSchema = z
  .object({ stopped: z.number() })
  .openapi("EndedShift");

export const operationStateSchema = z
  .object({ status: z.enum(WORK_ORDER_OPERATION_STATUSES) })
  .openapi("OperationState");

export const travelerSchema = z
  .object({
    lot: z.object({
      id: z.string(),
      number: z.string(),
      kind: z.string(),
      status: z.enum(LOT_STATUSES),
      quantity: quantity.openapi({ description: "Pieces it stands for." }),
    }),
    unitStatus: z.enum(WORK_ORDER_UNIT_STATUSES),
    inStock: z.boolean().nullable().openapi({
      description:
        "Whether the unit is in stock. Null unless the caller holds stock:adjust and Inventory is on; always null on a shared device.",
    }),
    stockPlace: z
      .object({ siteId: z.string(), binId: z.string().nullable() })
      .nullable()
      .openapi({
        description:
          "Where it is in stock (binId null: no location), to the same callers. Null when it is not in stock or in more than one place.",
      }),
    position: z.number(),
    unitCount: z.number(),
    order: z.object({
      id: z.string(),
      number: z.string(),
      status: z.enum(WORK_ORDER_STATUSES),
      dueDate: z.string().nullable(),
      customerName: z.string().nullable(),
    }),
    item: floorCardSchema.shape.item,
    operations: z.array(
      operationRefSchema.extend({
        rework: z.boolean(),
        good: quantity,
        scrapped: quantity,
        reworked: quantity,
        doneAt: nullableResponseTimestamp,
        doneBy: named.nullable(),
      }),
    ),
    nextOperationId: z.string().nullable().openapi({
      description: "Where the unit goes now.",
    }),
    history: z.array(
      z.object({
        id: z.string(),
        type: z.enum(["report", "step"]),
        operation: z.string(),
        kind: z.enum(WORK_ORDER_QUANTITY_KINDS).nullable(),
        quantity: quantity.nullable(),
        reason: z.string().nullable(),
        step: z.string().nullable(),
        value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
        passed: z.boolean().nullable(),
        note: z.string().nullable(),
        by: named.nullable(),
        at: responseTimestamp,
      }),
    ),
    parts: z
      .array(
        z.object({
          lotId: z.string().nullable(),
          number: z.string().nullable(),
          item: z.object({ number: z.string(), name: z.string() }),
          quantity,
        }),
      )
      .openapi({ description: "Tracked parts that went into it." }),
    builtInto: z
      .array(
        z.object({
          lotId: z.string(),
          number: z.string(),
          item: z.object({ number: z.string(), name: z.string() }),
        }),
      )
      .openapi({
        description:
          "The units it went into, one step forward (at most 10), of orders the caller can see.",
      }),
  })
  .openapi("UnitTraveler");

export const floorScanSchema = z
  .object({
    matches: z.array(
      z.object({
        type: z.enum(["unit", "operation"]),
        id: z.string(),
        label: z.string(),
        detail: z.string().openapi({ description: "The order's number." }),
      }),
    ),
  })
  .openapi("FloorScan");

export type FloorCard = z.input<typeof floorCardSchema>;

export const operationModelsSchema = z
  .object({ files: z.array(recordFileSchema) })
  .openapi("FloorOperationModels");
