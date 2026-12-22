import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import {
  ACTION_KINDS,
  CALIBRATION_RESULTS,
  CONTAINMENT_STATES,
  DISPOSITIONS,
  GAUGE_GATES,
  GAUGE_ROLES,
  GAUGE_STATUSES,
  ISSUE_SEVERITIES,
  ISSUE_SOURCES,
  LINK_TARGET_TYPES,
} from "./types";

const person = z
  .object({ id: z.string(), name: z.string(), image: z.string().nullable() })
  .nullable()
  .openapi("QualityPerson");

const assignee = z.object({
  id: z.string(),
  name: z.string(),
  image: z.string().nullable(),
});

const taskRef = z
  .object({
    id: z.string(),
    key: z.string(),
    title: z.string(),
    projectId: z.string(),
    status: z.string(),
    dueDate: nullableResponseTimestamp,
    assignees: z.array(assignee),
  })
  .openapi("QualityTaskRef");

export const findingSchema = z
  .object({
    code: z.string(),
    severity: z.enum(["warn", "block"]),
    message: z.string(),
  })
  .openapi("QualityRuleFinding");

export const qualitySettingsSchema = z
  .object({
    gaugeGate: z.enum(GAUGE_GATES),
    dueSoonDays: z.number(),
    calibrationProjectId: z.string().nullable(),
    closeRequiresVerification: z.boolean(),
    allowReducedInspection: z.boolean(),
  })
  .openapi("QualitySettings");

export const issueTypeSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    archivedAt: nullableResponseTimestamp,
    issueCount: z.number(),
  })
  .openapi("QualityIssueType");

export const issueTypeListSchema = z
  .object({ types: z.array(issueTypeSchema) })
  .openapi("QualityIssueTypeList");

export const issueTemplateSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    source: z.enum(ISSUE_SOURCES).nullable(),
    severity: z.enum(ISSUE_SEVERITIES).nullable(),
    issueTypeId: z.string().nullable(),
    lineDescription: z.string().nullable(),
    updatedAt: responseTimestamp,
  })
  .openapi("QualityIssueTemplate");

export const issueTemplateListSchema = z
  .object({ templates: z.array(issueTemplateSchema) })
  .openapi("QualityIssueTemplateList");

export const issueSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    workspaceId: z.string(),
    projectId: z.string(),
    task: taskRef,
    source: z.enum(ISSUE_SOURCES),
    severity: z.enum(ISSUE_SEVERITIES),
    issueType: z.object({ id: z.string(), name: z.string() }).nullable(),
    quantity: z.number().nullable(),
    supplierId: z.string().nullable().openapi({
      description:
        "The supplier the problem came from (a supplier NCR), or null. Read the supplier itself through the supplier routes.",
    }),
    containment: z.enum(CONTAINMENT_STATES).openapi({
      description:
        "Derived from the containment actions: not_needed (none), uncontained (one is open) or contained (all done).",
    }),
    lines: z.object({ total: z.number(), pending: z.number() }),
    closedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
  })
  .openapi("QualityIssueSummary");

export const issueListSchema = z
  .object({
    issues: z.array(issueSummarySchema),
    nextCursor: z.string().nullable(),
  })
  .openapi("QualityIssueList");

export const issueLineSchema = z
  .object({
    id: z.string(),
    itemId: z.string().nullable().openapi({
      description: "The affected item (Items app), when one was picked.",
    }),
    description: z.string(),
    lotId: z.string().nullable().openapi({
      description:
        "The batch or serial number (Lots app), when one was picked.",
    }),
    lotOrSerial: z.string().nullable(),
    quantity: z.number().nullable(),
    disposition: z.enum(DISPOSITIONS),
    decidedBy: person,
    decidedAt: nullableResponseTimestamp,
    reworkDoneAt: nullableResponseTimestamp.openapi({
      description:
        "When a person marked the rework or repair done. Until then a lot on the line stays on hold.",
    }),
    note: z.string().nullable(),
    holdSuggested: z.boolean().openapi({
      description:
        "The NCR would hold this line's lot, but whoever wrote it may not hold lots (lot:hold). Someone who may holds it with POST …/hold-lots.",
    }),
    createdAt: responseTimestamp,
  })
  .openapi("QualityIssueLine");

export const issueLinkSchema = z
  .object({
    id: z.string(),
    targetType: z.enum(LINK_TARGET_TYPES),
    targetId: z.string().nullable(),
    label: z.string().nullable().openapi({
      description:
        "The target's name or number; null when the caller can't see it.",
    }),
    hidden: z.boolean().openapi({
      description: "The target is in a project the caller can't see.",
    }),
    projectId: z.string().nullable().openapi({
      description: "Inspections: the project the inspection is in.",
    }),
    referenceKind: z.string().nullable(),
    referenceText: z.string().nullable(),
    createdAt: responseTimestamp,
  })
  .openapi("QualityIssueLink");

export const actionSchema = z
  .object({
    taskId: z.string(),
    key: z.string(),
    title: z.string(),
    kind: z.enum(ACTION_KINDS),
    done: z.boolean(),
    cancelled: z.boolean(),
    dueDate: nullableResponseTimestamp,
    projectId: z.string(),
    status: z.string(),
    assignees: z.array(assignee),
    issue: z.object({ id: z.string(), number: z.string() }),
  })
  .openapi("QualityAction");

export const actionListSchema = z
  .object({ actions: z.array(actionSchema) })
  .openapi("QualityActionList");

export const issueSchema = issueSummarySchema
  .extend({
    closedBy: person,
    createdBy: person,
    lineItems: z.array(issueLineSchema),
    links: z.array(issueLinkSchema),
    actions: z.array(actionSchema),
    closeFindings: z.array(findingSchema).openapi({
      description:
        "What closing would meet right now: blocks to clear and warnings to acknowledge.",
    }),
  })
  .openapi("QualityIssue");

export const issueForTaskSchema = z
  .object({ issue: issueSchema.nullable() })
  .openapi("QualityIssueForTask");

export const createdIssueSchema = z
  .object({
    issue: issueSchema,
    created: z.boolean().openapi({
      description: "false when the inspection already had its NCR.",
    }),
  })
  .openapi("CreatedQualityIssue");

export const deletedSchema = z
  .object({ id: z.string() })
  .openapi("QualityDeleted");

export const gaugeSchema = z
  .object({
    registerItemId: z.string(),
    number: z.string(),
    code: z.string(),
    name: z.string(),
    registerStatus: z.string().openapi({
      description:
        "The asset's status in the register; a retired gauge can't measure.",
    }),
    properties: z
      .array(z.object({ key: z.string(), value: z.string() }))
      .openapi({
        description: "The asset's own fields, such as maker or serial number.",
      }),
    location: z.object({ id: z.string(), name: z.string() }).nullable(),
    status: z.enum(GAUGE_STATUSES).openapi({
      description:
        "Derived on read: pending (never calibrated), in_calibration, due_soon, overdue or failed.",
    }),
    gaugeRole: z.enum(GAUGE_ROLES),
    calibrationIntervalDays: z.number(),
    lastCalibratedAt: nullableResponseTimestamp,
    lastResult: z.enum(CALIBRATION_RESULTS).nullable(),
    nextCalibrationDue: nullableResponseTimestamp,
    owner: person,
    dueTaskId: z.string().nullable(),
  })
  .openapi("Gauge");

export const gaugeListSchema = z
  .object({
    gauges: z.array(gaugeSchema),
    counts: z.record(z.enum(GAUGE_STATUSES), z.number()).openapi({
      description: "Gauges in use by status; retired ones are not counted.",
    }),
    retiredCount: z.number(),
  })
  .openapi("GaugeList");

const readingSchema = z.object({
  label: z.string(),
  nominal: z.number().nullable(),
  reading: z.number().nullable(),
  unit: z.string().nullable(),
});

export const calibrationRecordSchema = z
  .object({
    id: z.string(),
    registerItemId: z.string(),
    calibratedAt: responseTimestamp,
    result: z.enum(CALIBRATION_RESULTS),
    asFound: z.array(readingSchema),
    asLeft: z.array(readingSchema),
    standardUsed: z.string().nullable(),
    temperature: z.number().nullable(),
    humidity: z.number().nullable(),
    performedBy: person,
    performedByText: z.string().nullable(),
    taskId: z.string().nullable(),
    certificateAttachmentId: z.string().nullable(),
    note: z.string().nullable(),
    createdBy: person,
    createdAt: responseTimestamp,
  })
  .openapi("CalibrationRecord");

export const calibrationListSchema = z
  .object({ records: z.array(calibrationRecordSchema) })
  .openapi("CalibrationRecordList");

export const gaugeDetailSchema = gaugeSchema
  .extend({
    dueTask: z
      .object({
        id: z.string(),
        key: z.string(),
        title: z.string(),
        projectId: z.string(),
      })
      .nullable()
      .openapi({
        description:
          "The open calibration task; null when there is none or its project is hidden from the caller.",
      }),
    records: z.array(calibrationRecordSchema),
  })
  .openapi("GaugeDetail");

const countRow = z.object({
  key: z.string(),
  label: z.string(),
  count: z.number(),
});

export const dashboardSchema = z
  .object({
    open: z.number(),
    uncontained: z.number().openapi({
      description: "Open NCRs with a containment action still open.",
    }),
    overdueActions: z.number().openapi({
      description:
        "Open actions of open NCRs whose due day is past (the workspace's time zone).",
    }),
    closedLast30Days: z.number(),
    averageDaysToClose: z.number().nullable().openapi({
      description: "Over NCRs closed in the last 90 days.",
    }),
    weekly: z
      .array(
        z.object({
          weekStart: z.string(),
          opened: z.number(),
          closed: z.number(),
        }),
      )
      .openapi({
        description: "The last 12 weeks, oldest first (UTC weeks from Monday).",
      }),
    byType: z.array(countRow),
    bySeverity: z.array(countRow),
    bySource: z.array(countRow),
    ageing: z.array(countRow).openapi({
      description: "Open NCRs by age: 0-7, 8-30, 31-90 and over 90 days.",
    }),
    inspections: z
      .object({
        completed: z.number(),
        failed: z.number(),
      })
      .openapi({ description: "Completed inspections of the last 30 days." }),
    gauges: z
      .record(z.enum(GAUGE_STATUSES), z.number())
      .nullable()
      .openapi({ description: "Gauges by status; null without gauge:read." }),
  })
  .openapi("QualityDashboard");
