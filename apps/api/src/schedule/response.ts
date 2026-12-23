import {
  SCHEDULE_DEADLINES,
  SCHEDULE_DELAYS,
  SCHEDULE_RUN_OUTCOMES,
  WORK_ORDER_OPERATION_STATUSES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import {
  HOURS_SOURCES,
  RUN_TRIGGERS,
  STAFFING_WARNINGS,
  STALE_REASONS,
} from "./codes";

// What the schedule screens read. Times are instants; days are YYYY-MM-DD in
// the time zone of the answer. Orders of projects the caller can't see are
// left out, except that their hours show as "busy", so a work center never
// looks free when it isn't. No cost, price or reason of an absence anywhere.

const named = z.object({ id: z.string(), name: z.string() });
const day = z.string().openapi({ format: "date" });
const span = z.object({ start: responseTimestamp, end: responseTimestamp });
const timeZone = z
  .string()
  .openapi({ description: "The site's time zone, else the workspace's." });

export const settingsSchema = z
  .object({
    staffingRequired: z.boolean().openapi({
      description: "Plan only the hours somebody is put on the work center.",
    }),
    skillsRequired: z.boolean().openapi({
      description: "Plan work that needs a skill only where a person has it.",
    }),
    waitForMaterial: z.boolean().openapi({
      description:
        "Start an operation only once its material should be there. Off: missing material is shown, and nothing waits for it.",
    }),
    autoPlan: z.boolean().openapi({
      description: "Plan again by itself after a change.",
    }),
  })
  .openapi("ScheduleSettings");

const runSchema = z.object({
  id: z.string(),
  outcome: z.enum(SCHEDULE_RUN_OUTCOMES),
  trigger: z.enum(RUN_TRIGGERS),
  startedAt: responseTimestamp,
  finishedAt: nullableResponseTimestamp,
  orders: z.number(),
  operations: z.number(),
  late: z.number(),
});

export const planStateSchema = z
  .object({
    planning: z.boolean().openapi({
      description: "A plan is being made, or will be in a moment.",
    }),
    run: runSchema.nullable().openapi({
      description: "The plan the answer comes from; null: none yet.",
    }),
    staleOrders: z.number().openapi({
      description: "Orders that changed after the plan was made.",
    }),
    autoPlan: z.boolean(),
  })
  .openapi("SchedulePlanState");

const planWorkCenterSchema = named.extend({
  site: named.nullable(),
  timeZone,
  down: z.boolean(),
  hoursFrom: z.enum(HOURS_SOURCES),
  windows: z.array(span).openapi({
    description: "When it is open, holidays and breaks taken out.",
  }),
  closures: z
    .array(
      span.extend({
        kind: z.enum(["down", "maintenance"]),
        order: z
          .object({ id: z.string(), number: z.string() })
          .nullable()
          .openapi({
            description:
              "The maintenance order; null when the caller can't see it, or when the machine's own signal closed it.",
          }),
        openEnded: z.boolean().openapi({
          description: "Nobody said when it ends; it lasts as far as is known.",
        }),
      }),
    )
    .openapi({
      description:
        "Maintenance, or a machine that reports down, that takes it out of use.",
    }),
  busy: z.array(span).openapi({
    description: "Work of orders the caller can't see.",
  }),
});

export const planOrderSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    item: z.object({
      id: z.string(),
      number: z.string(),
      name: z.string(),
      unit: z.string().nullable(),
    }),
    quantity: z.string(),
    completedQuantity: z.string(),
    status: z.enum(WORK_ORDER_STATUSES),
    priority: z.enum(WORK_ORDER_PRIORITIES),
    site: named.nullable(),
    project: named,
    taskId: z.string(),
    customerName: z.string().nullable(),
    startDate: day.nullable(),
    dueDate: day.nullable(),
    deadline: z.enum(SCHEDULE_DEADLINES).openapi({
      description:
        "How much the due date matters: none (never late, planned last), asap (planned first), soft or hard.",
    }),
    projectedStart: nullableResponseTimestamp,
    projectedEnd: nullableResponseTimestamp,
    late: z.boolean().openapi({
      description: "Projected to finish after its due date.",
    }),
    lateSince: nullableResponseTimestamp,
    stale: z.boolean().openapi({
      description: "It changed after the plan was made.",
    }),
    staleReason: z.enum(STALE_REASONS).nullable(),
  })
  .openapi("ScheduleOrder");

export const delaySchema = z
  .object({
    code: z.enum(SCHEDULE_DELAYS),
    until: nullableResponseTimestamp.openapi({
      description: "When the cause ends.",
    }),
    order: z
      .object({ id: z.string(), number: z.string() })
      .nullable()
      .openapi({ description: "The order it waits for, if it may be named." }),
    operation: named.nullable(),
    workCenter: named.nullable(),
    count: z.number().nullable().openapi({
      description: "How many operations are ahead of it.",
    }),
  })
  .openapi("ScheduleDelayReason", {
    description:
      "Why it can't start earlier. A code; the app puts it into words.",
  });

export const planOperationSchema = z
  .object({
    id: z.string(),
    orderId: z.string(),
    name: z.string(),
    position: z.number(),
    status: z.enum(WORK_ORDER_OPERATION_STATUSES),
    process: named.nullable(),
    workCenterId: z.string().nullable().openapi({
      description:
        "The work center the plan uses: the operation's own, else the one that finishes first.",
    }),
    ownWorkCenterId: z.string().nullable().openapi({
      description: "The work center people chose; null: the plan chooses.",
    }),
    assignee: named.nullable(),
    dependsOn: z.array(z.string()),
    start: nullableResponseTimestamp,
    end: nullableResponseTimestamp,
    remainingMinutes: z.number().openapi({
      description: "Work still to do, setup included.",
    }),
    needBy: nullableResponseTimestamp.openapi({
      description:
        "When it has to be done for the order to be on time; never a due date.",
    }),
    needByPinned: z.boolean(),
    behindTarget: z.boolean().openapi({
      description: "Projected to finish after needBy.",
    }),
    pinnedStart: nullableResponseTimestamp.openapi({
      description: "A person said it starts then, not before.",
    }),
    delay: delaySchema.nullable(),
    rank: z.number().nullable().openapi({
      description: "Its place in the queue, when people set one.",
    }),
    suggestedRank: z.number().nullable().openapi({
      description: "The plan's suggestion: 1 starts first at its work center.",
    }),
    bars: z.array(span.extend({ userId: z.string().nullable() })),
  })
  .openapi("ScheduleOperation");

export const planSchema = planStateSchema
  .extend({
    timeZone,
    now: responseTimestamp,
    workCenters: z.array(planWorkCenterSchema),
    orders: z.array(planOrderSchema).openapi({
      description:
        "Every open order of the site, also without a due date or a plan.",
    }),
    operations: z.array(planOperationSchema).openapi({
      description:
        "Those that overlap the time asked for, and those without a place in the plan.",
    }),
    people: z.array(named).openapi({
      description: "The names behind the bars' userId.",
    }),
    truncated: z.boolean().openapi({
      description:
        "There were more orders or operations than one answer holds.",
    }),
  })
  .openapi("SchedulePlan");

export const operationWhySchema = planOperationSchema
  .extend({
    order: planOrderSchema,
    workCenter: named
      .extend({
        hoursFrom: z.enum(HOURS_SOURCES),
        hours: z
          .array(
            z.object({
              name: z.string().nullable(),
              start: z.string(),
              end: z.string(),
              days: z.array(z.number()).openapi({
                description: "0 Sunday to 6 Saturday.",
              }),
            }),
          )
          .openapi({ description: "The shifts or the working hours, HH:MM." }),
      })
      .nullable(),
    setupMinutes: z.number(),
    runMinutes: z.number().openapi({ description: "For all its pieces." }),
    workMinutes: z.number().openapi({
      description: "Setup and run together, when nothing is done.",
    }),
    before: z.array(
      named.extend({
        end: nullableResponseTimestamp,
        done: z.boolean(),
        order: z
          .object({ id: z.string(), number: z.string() })
          .nullable()
          .openapi({
            description: "Set when it is in another order, for a made part.",
          }),
      }),
    ),
    qualified: z.array(named).nullable().openapi({
      description:
        "Who may do it, when the process asks for a skill; null: anyone.",
    }),
    material: z
      .array(
        z.object({
          item: z.object({
            id: z.string(),
            number: z.string(),
            name: z.string(),
          }),
          short: z.string(),
          unit: z.string(),
          expectedOn: day.nullable().openapi({
            description:
              "When enough should be there; null: nothing says when.",
          }),
        }),
      )
      .openapi({
        description: "What is missing for it, if the caller may see stock.",
      }),
  })
  .openapi("ScheduleOperationWhy");

export const whatIfSchema = z
  .object({
    start: nullableResponseTimestamp,
    finish: nullableResponseTimestamp.openapi({
      description:
        "The best that can be done if it goes first; null: it can't.",
    }),
    currentFinish: nullableResponseTimestamp,
    dueDate: day.nullable(),
    late: z.boolean(),
    operations: z.array(
      named.extend({
        workCenter: named.nullable(),
        start: nullableResponseTimestamp,
        end: nullableResponseTimestamp,
        delay: delaySchema.nullable(),
      }),
    ),
    displaced: z.array(
      z.object({
        orderId: z.string(),
        number: z.string(),
        dueDate: day.nullable(),
        from: nullableResponseTimestamp,
        to: nullableResponseTimestamp,
        late: z.boolean().openapi({ description: "It would be late then." }),
        becomesLate: z.boolean(),
      }),
    ),
    hiddenDisplaced: z.number().openapi({
      description: "Orders the caller can't see that would finish later.",
    }),
  })
  .openapi("ScheduleWhatIf");

export const publishedSchema = z
  .object({
    workCenters: z.number(),
    operations: z.number().openapi({
      description: "Operations whose place in the queue changed.",
    }),
  })
  .openapi("SchedulePublished");

export const capacitySchema = z
  .object({
    timeZone,
    staffingRequired: z.boolean(),
    weeks: z.array(z.object({ start: day, end: day })),
    workCenters: z.array(
      named.extend({
        site: named.nullable(),
        cells: z.array(
          z.object({
            week: day,
            availableMinutes: z.number().openapi({
              description: "Open hours without maintenance.",
            }),
            bookedMinutes: z.number(),
            staffedMinutes: z.number().nullable().openapi({
              description:
                "Hours of the people put there; null when nobody is planned that week.",
            }),
          }),
        ),
      }),
    ),
  })
  .openapi("ScheduleCapacity");

export const assignmentSchema = z
  .object({
    id: z.string(),
    userId: z.string(),
    workCenterId: z.string(),
    day,
    shiftId: z.string().nullable(),
    hours: z.number().nullable().openapi({
      description: "Null: the whole shift or day.",
    }),
    overtime: z.boolean(),
    note: z.string().nullable(),
    warnings: z.array(z.enum(STAFFING_WARNINGS)),
  })
  .openapi("StaffingAssignment");

export const staffingSchema = z
  .object({
    timeZone,
    days: z.array(
      z.object({
        day,
        closed: z.boolean().openapi({ description: "A holiday." }),
      }),
    ),
    workCenters: z.array(
      named.extend({
        site: named.nullable(),
        days: z.array(
          z.object({
            day,
            openMinutes: z.number(),
            bookedMinutes: z.number(),
          }),
        ),
      }),
    ),
    shifts: z.array(
      named.extend({
        siteId: z.string().nullable(),
        start: z.string(),
        end: z.string(),
        days: z.array(z.number()),
      }),
    ),
    people: z.array(
      named.extend({
        image: z.string().nullable(),
        departmentName: z.string().nullable(),
        shiftId: z.string().nullable(),
        workCenterId: z.string().nullable().openapi({
          description: "Where they usually work.",
        }),
        away: z
          .array(
            z.object({
              from: day,
              to: day,
              hours: z.number().nullable().openapi({
                description: "Hours off on each day; null: the whole day.",
              }),
            }),
          )
          .openapi({ description: "When, never why." }),
      }),
    ),
    assignments: z.array(assignmentSchema),
  })
  .openapi("StaffingBoard");

export const staffingCopySchema = z
  .object({
    created: z.number(),
    skipped: z.number().openapi({
      description:
        "Already there, on a holiday, or of somebody who is away that day.",
    }),
  })
  .openapi("StaffingCopy");
