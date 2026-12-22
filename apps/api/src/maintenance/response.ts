import { machineNowSchema } from "../machine-signal/response";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { importProblemFields } from "../record-import/problems";
import {
  failureModeTypeSchema,
  orderImpactSchema,
  orderSeveritySchema,
  orderSourceSchema,
  orderStatusSchema,
  planFrequencySchema,
  processTypeSchema,
  skillPolicySchema,
  timeUnitSchema,
} from "./schema";

// Responses never carry rates or costs: work-center rates are cost_rate rows
// behind cost_rate:read, served by the Costing app.

const refSchema = z
  .object({ id: z.string(), name: z.string() })
  .openapi("MaintenanceRef");

const assetRefSchema = z
  .object({ id: z.string(), name: z.string(), code: z.string() })
  .openapi("MaintenanceAssetRef");

export const workCenterSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    siteId: z.string().nullable(),
    asset: assetRefSchema.nullable(),
    department: z.string().nullable(),
    defaultTimeUnit: timeUnitSchema,
    alwaysOn: z.boolean(),
    active: z.boolean(),
    down: z.boolean().openapi({
      description:
        "An open order with impact down names this work center (derived on read).",
    }),
    downSince: nullableResponseTimestamp,
    processes: z.array(refSchema),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("WorkCenter");

export const workCenterListSchema = z
  .object({ items: z.array(workCenterSchema) })
  .openapi("WorkCenterList");

const referenceSchema = z
  .object({
    key: z.enum([
      "orders",
      "plans",
      "processes",
      "routings",
      "work_orders",
      "machines",
    ]),
    count: z.number(),
  })
  .openapi("WorkCenterReference");

export const workCenterDeleteSchema = z
  .object({
    deleted: z.boolean(),
    references: z.array(referenceSchema).openapi({
      description:
        "What still uses the work center; it is deleted only when this is empty. Deactivate it instead.",
    }),
  })
  .openapi("WorkCenterDeleteResult");

export const workCenterImportSchema = z
  .object({
    dryRun: z.boolean(),
    created: z.number(),
    updated: z.number(),
    problems: z.array(
      z.object({ ...importProblemFields, column: z.string().nullable() }),
    ),
    ignoredColumns: z.array(z.string()).openapi({
      description:
        "Header names that match no column; their values are not imported.",
    }),
  })
  .openapi("WorkCenterImportResult");

export const processSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    name: z.string(),
    type: processTypeSchema,
    defaultTimeUnit: timeUnitSchema,
    requiresSkill: z.boolean(),
    skillPolicy: skillPolicySchema,
    active: z.boolean(),
    workCenters: z.array(refSchema),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("Process");

export const processListSchema = z
  .object({ items: z.array(processSchema) })
  .openapi("ProcessList");

export const failureModeSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    type: failureModeTypeSchema,
    active: z.boolean(),
  })
  .openapi("FailureMode");

export const failureModeListSchema = z
  .object({ items: z.array(failureModeSchema) })
  .openapi("FailureModeList");

export const settingsSchema = z
  .object({
    requestProjectId: z.string().nullable(),
    requestProjectName: z.string().nullable(),
  })
  .openapi("MaintenanceSettings");

export const orderSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    number: z.string(),
    task: z.object({
      id: z.string(),
      projectId: z.string(),
      projectSlug: z.string(),
      number: z.number().nullable(),
      title: z.string(),
      priority: z.string(),
      dueDate: nullableResponseTimestamp,
      assigneeId: z.string().nullable(),
      assigneeName: z.string().nullable(),
    }),
    status: orderStatusSchema,
    source: orderSourceSchema,
    severity: orderSeveritySchema,
    impact: orderImpactSchema,
    takesOffline: z.boolean(),
    workCenter: refSchema.nullable(),
    extraWorkCenters: z.array(refSchema),
    asset: assetRefSchema.nullable(),
    plannedStart: nullableResponseTimestamp,
    plannedEnd: nullableResponseTimestamp,
    actualStart: nullableResponseTimestamp,
    actualEnd: nullableResponseTimestamp,
    suspectedFailureMode: refSchema.nullable(),
    actualFailureMode: refSchema.nullable(),
    planId: z.string().nullable(),
    occurrenceDate: z.string().nullable(),
    fromFloor: z.boolean(),
    allowedActions: z
      .array(z.enum(["edit", "edit_actuals", "delete"]))
      .openapi({
        description:
          "What the caller may do now. A completed or cancelled order keeps only its actual times and actual failure mode editable until its task is reopened.",
      }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("MaintenanceOrder");

export const orderListSchema = z
  .object({
    items: z.array(orderSchema),
    truncated: z.boolean(),
  })
  .openapi("MaintenanceOrderList");

export const deletedSchema = z
  .object({ id: z.string() })
  .openapi("MaintenanceDeleted");

export const planSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    project: z.object({ id: z.string(), name: z.string() }).nullable().openapi({
      description: "Null when the project was deleted; the plan pauses.",
    }),
    workCenter: refSchema.nullable(),
    asset: assetRefSchema.nullable(),
    checklistId: z.string().nullable(),
    checklistName: z.string().nullable(),
    assigneeId: z.string().nullable(),
    assigneeName: z.string().nullable(),
    frequency: planFrequencySchema,
    interval: z.number(),
    weekdays: z.array(z.number()),
    skipNonWorkingDays: z.boolean(),
    priority: z.string(),
    estimatedMinutes: z.number().nullable(),
    takesOffline: z.boolean(),
    leadDays: z.number(),
    parts: z.string().nullable(),
    anchorDate: z.string(),
    nextDueDate: z.string().nullable(),
    usage: z
      .object({
        meter: z.enum(["run_hours", "pieces"]),
        every: z.number(),
        since: responseTimestamp,
        used: z.number().openapi({
          description:
            "Hours run or pieces made since `since`, to one decimal. Pieces of projects the caller can't see are left out.",
        }),
        due: z.boolean(),
      })
      .nullable()
      .openapi({
        description:
          "The usage count next to the calendar, or null for a calendar-only plan.",
      }),
    lastGeneratedAt: nullableResponseTimestamp,
    active: z.boolean(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("MaintenancePlan");

export const planListSchema = z
  .object({ items: z.array(planSchema) })
  .openapi("MaintenancePlanList");

export const generateResultSchema = z
  .object({
    created: z.number(),
    nextDueDate: z.string().nullable(),
  })
  .openapi("MaintenancePlanGenerateResult");

const bucketSchema = z.object({
  period: z.string().openapi({ description: "YYYY-MM-DD or YYYY-MM." }),
  value: z.number(),
});

const periodKpiSchema = z.object({
  from: z.string(),
  to: z.string(),
  mttrMinutes: z.number().nullable().openapi({
    description:
      "Mean time to repair: total minutes from actual start to actual end of completed reactive orders, over their count. Null without repairs.",
  }),
  repairs: z.number(),
  failures: z.number().openapi({
    description: "Reactive orders raised in the period.",
  }),
  downtimeMinutes: z.number().openapi({
    description:
      "Minutes work centers were held down by orders with impact down in the period, summed over work centers; overlapping orders on one work center count once, cancelled orders count nothing.",
  }),
  mtbfMinutes: z.number().nullable().openapi({
    description:
      "Mean time between failures: operating minutes of the active work centers over the reactive orders raised on them. Null without a failure.",
  }),
  operatingMinutes: z.number().openapi({
    description:
      "Running time the machines reported where they sent signals, else working hours less maintenance downtime.",
  }),
});

const uptimeSourceSchema = z.enum(["machine", "calendar", "mixed"]).openapi({
  description:
    "machine: measured by the machine's own signals; calendar: working hours of the work center less downtime (and, for OEE, recorded stops); mixed: signals while the machine was heard, the calendar for the rest.",
});

export const kpiSchema = z
  .object({
    current: periodKpiSchema,
    previous: periodKpiSchema.openapi({
      description: "The period of the same length just before, to compare.",
    }),
    mtbfSeries: z.array(bucketSchema).openapi({
      description: "MTBF in minutes per day or month that had failures.",
    }),
    mtbfByWorkCenter: z.array(
      refSchema.extend({
        source: uptimeSourceSchema,
        operatingMinutes: z.number(),
        failures: z.number(),
        mtbfMinutes: z.number().nullable(),
      }),
    ),
    mttrSeries: z.array(bucketSchema),
    failureSeries: z.array(bucketSchema),
    worstWorkCenters: z.array(refSchema.extend({ failures: z.number() })),
    worstAssets: z.array(assetRefSchema.extend({ failures: z.number() })),
    worstDowntime: z.array(refSchema.extend({ minutes: z.number() })),
    failureModes: z.array(refSchema.extend({ count: z.number() })),
    backlog: z.object({
      overdue: z.number(),
      dueToday: z.number(),
      dueSoon: z.number(),
    }),
    open: z.object({
      total: z.number(),
      reactive: z.number(),
      scheduled: z.number(),
      downWorkCenters: z.number(),
    }),
  })
  .openapi("MaintenanceKpis");

export const scoreboardSchema = z
  .object({
    generatedAt: responseTimestamp,
    items: z.array(
      z.object({
        workCenter: refSchema,
        down: z.boolean(),
        downSince: nullableResponseTimestamp,
        overdue: z.number(),
        dueToday: z.number(),
        dueSoon: z.number(),
        unplanned: z.number().openapi({
          description: "Reactive orders raised in the last 30 days.",
        }),
        lastCompleted: z
          .object({
            number: z.string(),
            at: responseTimestamp,
            byName: z.string().nullable(),
          })
          .nullable(),
        state: z.enum(["good", "alert"]).openapi({
          description: "alert while down or with overdue preventive work.",
        }),
        machine: machineNowSchema.openapi({
          description: "What its machine says; null without one that does.",
        }),
      }),
    ),
  })
  .openapi("MaintenanceScoreboard");

export const assetSummarySchema = z
  .object({
    down: z.boolean(),
    workCenter: refSchema.nullable(),
    openOrders: z.number(),
    nextPlanned: z
      .object({ planId: z.string(), name: z.string(), date: z.string() })
      .nullable(),
    mttrMinutes: z.number().nullable(),
    downtimeMinutes: z.number().openapi({
      description: "Minutes down over the last 90 days.",
    }),
  })
  .openapi("MaintenanceAssetSummary");

const ratioSchema = z.number().nullable().openapi({
  description:
    "0 to 1; null when it can't be worked out from what was recorded.",
});
const oeeFiguresSchema = z.object({
  plannedMinutes: z.number().openapi({
    description: "Working minutes in the period by the work center's hours.",
  }),
  runningMinutes: z.number().openapi({
    description:
      "Of those, the minutes it ran: from its machine's signals while it was heard, else working minutes less downtime and recorded stops.",
  }),
  good: z.number().nullable().openapi({
    description: "Good pieces reported; null while Production is off.",
  }),
  scrap: z.number().nullable(),
  availability: ratioSchema,
  performance: ratioSchema,
  quality: ratioSchema,
  oee: ratioSchema,
  performanceCapped: z.boolean().openapi({
    description:
      "The pieces took less time than their operations' run time: performance is shown as 100%.",
  }),
});

export const oeeSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    productionOn: z.boolean().openapi({
      description:
        "Without Production there are no reported pieces, so performance and quality are null.",
    }),
    total: oeeFiguresSchema,
    workCenters: z.array(
      oeeFiguresSchema.extend({
        id: z.string(),
        name: z.string(),
        source: uptimeSourceSchema,
        downMinutes: z.number(),
        stopMinutes: z.number(),
      }),
    ),
  })
  .openapi("MaintenanceOee");
