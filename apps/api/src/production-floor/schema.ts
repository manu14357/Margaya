import {
  TIME_ENTRY_WORK_KINDS,
  WORK_ORDER_OPERATION_STATUSES,
  WORK_ORDER_QUANTITY_KINDS,
} from "../database/schema";
import { z } from "../openapi";
import { MAX_SCAN_CODE } from "../scan/resolve";
import { acknowledgedWarningsField } from "../utils/posting";

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "A decimal number")
  .openapi({ description: "Decimal text, in the item's unit.", example: "5" });

/**
 * When the person tapped. A device that was offline sends it, so a timer
 * starts at the tap and not when the signal came back.
 */
const occurredAt = z.iso.datetime({ offset: true }).optional().openapi({
  description:
    "When it was done, for an action that waited offline. At most 24 hours ago; left out: now.",
});

const write = { acknowledgedWarnings: acknowledgedWarningsField, occurredAt };

/** Serial units of one report: more than this is several reports. */
export const MAX_UNITS_PER_REPORT = 200;

export const workspaceParam = z.object({ workspaceId: z.string() });
export const workCenterParam = workspaceParam.extend({
  workCenterId: z.string(),
});
export const machineDownBody = z
  .object({
    note: z.string().trim().min(1).max(500).openapi({
      description: "What is wrong, in a few words.",
    }),
    failureModeId: z.string().min(1).nullable().optional().openapi({
      description: "A failure mode from the Maintenance list, when known.",
    }),
  })
  .openapi("MarkMachineDownInput");
export const operationParam = workspaceParam.extend({
  operationId: z.string(),
});
export const reportParam = operationParam.extend({ quantityId: z.string() });
export const stepParam = operationParam.extend({ stepId: z.string() });
export const lotParam = workspaceParam.extend({ lotId: z.string() });

export const queueQuery = z.object({
  workCenterId: id.optional().openapi({
    description: 'One work center\'s queue; "none": without a work center.',
  }),
  status: z
    .string()
    .max(100)
    .optional()
    .transform((value) => value?.split(",").filter(Boolean))
    .pipe(z.array(z.enum(WORK_ORDER_OPERATION_STATUSES)).optional())
    .openapi({
      type: "string",
      description: "Statuses, separated by commas; every open one by default.",
      example: "ready,in_progress",
    }),
  assigneeId: id.optional().openapi({
    description: 'A person\'s id, "me" or "none".',
  }),
  projectId: id.optional(),
  q: z.string().trim().max(200).optional().openapi({
    description: "Operation, order number, item, reference or customer.",
  }),
});

export const scanQuery = z.object({
  code: z.string().min(1).max(MAX_SCAN_CODE).openapi({
    description: "The text of the label, as the scanner read it.",
  }),
});

export const startBody = z
  .object({
    kind: z.enum(TIME_ENTRY_WORK_KINDS).default("labour").openapi({
      description:
        "setup and labour are the caller's own time; machine is the work center's.",
    }),
    ...write,
  })
  .openapi("StartOperationInput");

export const pauseBody = z
  .object({
    kind: z.literal("machine").optional().openapi({
      description: "Stops the machine instead of the caller's own timer.",
    }),
    occurredAt,
  })
  .openapi("PauseOperationInput");

export const stopReasonBody = z
  .object({
    stopId: id.optional().openapi({
      description:
        "Left out: the newest stop of the operation the caller may speak for.",
    }),
    reasonId: id.nullable().optional().openapi({
      description: 'An active production reason of kind "stop".',
    }),
    note: text(2000),
    occurredAt,
  })
  .openapi("ExplainStopInput");

export const orderParam = workspaceParam.extend({ orderId: z.string() });

export const reportBody = z
  .object({
    kind: z.enum(WORK_ORDER_QUANTITY_KINDS),
    quantity,
    reasonId: id.nullable().optional(),
    lotIds: z
      .array(id)
      .max(MAX_UNITS_PER_REPORT)
      .refine((ids) => new Set(ids).size === ids.length, "Name a unit once")
      .optional()
      .openapi({
        description:
          "The units it is about. Serial units count one piece each, so the quantity is their number; a batch takes the whole quantity.",
      }),
    note: text(2000),
    ...write,
  })
  .openapi("ReportQuantityInput");

const instant = z.iso.datetime({ offset: true });
const unitIds = z
  .array(id)
  .max(MAX_UNITS_PER_REPORT)
  .refine((ids) => new Set(ids).size === ids.length, "Name a unit once")
  .optional();

export const earlierWorkBody = z
  .object({
    userId: id.nullable().openapi({
      description:
        "Who did the work: a member who can see the order. null with kind machine.",
    }),
    kind: z.enum(TIME_ENTRY_WORK_KINDS).default("labour").openapi({
      description:
        "setup and labour are the person's time; machine is the work center's.",
    }),
    start: instant.openapi({
      description:
        "At most 92 days ago. The work belongs to the day it starts on, in the workspace's time zone.",
    }),
    end: instant.openapi({
      description:
        "After the start, at most 24 hours later and not in the future. The pieces are dated here.",
    }),
    good: quantity.optional(),
    goodLotIds: unitIds.openapi({
      description: "The serial units or the batch the good pieces are.",
    }),
    scrap: quantity.optional().openapi({
      description: "Needs a reason or a note.",
    }),
    scrapReasonId: id.nullable().optional(),
    scrapLotIds: unitIds.openapi({
      description: "The serial units or the batch the scrapped pieces are.",
    }),
    note: text(2000),
    finish: z.boolean().optional().openapi({
      description:
        "Finishes the operation with it, under the checks of finishing it on the floor.",
    }),
    shortReason: text(500).openapi({
      description: "Why it is finished below its target.",
    }),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .refine(({ kind, userId }) => (kind === "machine") === (userId === null), {
    path: ["userId"],
    message: "Name the person, or null with kind machine",
  })
  .openapi("EarlierWorkInput");

export const reverseBody = z
  .object({ note: text(2000) })
  .openapi("ReverseQuantityInput");

export const finishBody = z
  .object({
    good: quantity.optional().openapi({
      description: "The last good pieces, reported with the finish.",
    }),
    shortReason: text(500).openapi({
      description: "Why it is finished below its target.",
    }),
    overrideReason: text(500).openapi({
      description:
        "Finishes although pieces, a required step, an inspection or the instruction is missing. Needs work_order:update, and work_order:supervise when a required instruction is not finished.",
    }),
    ...write,
  })
  .openapi("FinishOperationInput");

export const reopenBody = z
  .object({ reason: text(500) })
  .openapi("ReopenOperationInput");

export const stepAnswerBody = z
  .object({
    value: z
      .union([z.string().trim().max(2000), z.number().finite(), z.boolean()])
      .optional()
      .openapi({
        description:
          "true or false for a pass or fail step, a number, a text, or one of the options.",
      }),
    fileId: id.optional().openapi({
      description: "For a photo step: a file of the operation.",
    }),
    lotId: id.nullable().optional().openapi({
      description: "The unit it is about; left out: the whole operation.",
    }),
    note: text(2000),
    occurredAt,
  })
  .openapi("StepAnswerInput");

export const endShiftBody = z.object({ occurredAt }).openapi("EndShiftInput");

export const dispatchBody = z
  .object({
    workCenterId: id.nullable().optional().openapi({
      description: "Moves it to another work center; null: to none.",
    }),
    assigneeId: id.nullable().optional(),
    position: z
      .union([
        z.object({ before: id }),
        z.object({ after: id }),
        z.enum(["first", "last", "auto"]),
      ])
      .optional()
      .openapi({
        description:
          "Its place in the work center's queue: next to another operation, first, last, or auto (by priority and due date).",
      }),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Nothing to change",
  })
  .openapi("DispatchOperationInput");
