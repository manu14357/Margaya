import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting/preflight";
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
  REFERENCE_KINDS,
} from "./types";

export const NAME_MAX = 100;
export const TITLE_MAX = 200;
export const TEXT_MAX = 5000;
export const NOTE_MAX = 2000;
export const SHORT_MAX = 200;
export const MAX_READINGS = 50;
export const LIST_LIMIT_MAX = 100;

const id = (description: string) => z.string().min(1).openapi({ description });

export const workspaceIdParam = z.object({
  workspaceId: id("The workspace's id."),
});
export const issueIdParam = z.object({ issueId: id("The NCR's id.") });
export const issueTemplateIdParam = z.object({
  workspaceId: id("The workspace's id."),
  templateId: id("The NCR template's id."),
});
export const issueTypeIdParam = z.object({
  typeId: id("The NCR type's id."),
});
export const lineParam = z.object({
  issueId: id("The NCR's id."),
  lineId: id("The affected material line's id."),
});
export const linkParam = z.object({
  issueId: id("The NCR's id."),
  linkId: id("The link's id."),
});
export const actionParam = z.object({
  issueId: id("The NCR's id."),
  taskId: id("The action sub-task's id."),
});
export const taskIdParam = z.object({ taskId: id("The task's id.") });
export const gaugeParam = z.object({
  registerItemId: id("The register item's id (the gauge)."),
});

const acknowledgedWarnings = acknowledgedWarningsField;

const quantity = z.number().finite().min(0).max(1e12).nullable().optional();
const lotId = z.string().min(1).max(64).nullable().optional().openapi({
  description:
    "The affected batch or serial number; its item and number go on the line, and it is on hold until the material is decided. Needs lot:read and the Lots app on.",
});

// --- Settings and types ----------------------------------------------------

export const updateSettingsBody = z
  .object({
    gaugeGate: z.enum(GAUGE_GATES).optional().openapi({
      description:
        "block (default): an out-of-calibration gauge is refused on an inspection answer. warn: it needs its warning acknowledged.",
    }),
    dueSoonDays: z.number().int().min(0).max(365).optional().openapi({
      description: "A gauge is due soon this many days before its due date.",
    }),
    calibrationProjectId: z.string().min(1).nullable().optional().openapi({
      description:
        "Project where the daily job opens a calibration task for each gauge that falls due; null opens none.",
    }),
    closeRequiresVerification: z.boolean().optional().openapi({
      description:
        "Closing an NCR needs a done verification action (an effectiveness check).",
    }),
    allowReducedInspection: z.boolean().optional().openapi({
      description:
        "AQL inspection lots may switch to reduced sampling after 10 accepted lots in a row (off by default).",
    }),
  })
  .openapi("UpdateQualitySettings");

export const createIssueTypeBody = z
  .object({ name: z.string().trim().min(1).max(NAME_MAX) })
  .openapi("CreateQualityIssueType");

export const updateIssueTypeBody = z
  .object({
    name: z.string().trim().min(1).max(NAME_MAX).optional(),
    archived: z.boolean().optional().openapi({
      description:
        "Archive (true) or restore (false). Archived types stay on their NCRs but are not offered for new ones.",
    }),
  })
  .openapi("UpdateQualityIssueType");

// --- Templates -------------------------------------------------------------

const templateFields = {
  title: z.string().trim().max(TITLE_MAX).nullable().optional().openapi({
    description: "The title a new NCR task gets.",
  }),
  description: z.string().max(TEXT_MAX).nullable().optional(),
  source: z.enum(ISSUE_SOURCES).nullable().optional(),
  severity: z.enum(ISSUE_SEVERITIES).nullable().optional(),
  issueTypeId: z.string().min(1).nullable().optional().openapi({
    description: "A live NCR type of the workspace.",
  }),
  lineDescription: z
    .string()
    .trim()
    .max(SHORT_MAX)
    .nullable()
    .optional()
    .openapi({
      description: "The affected material line a new NCR starts with.",
    }),
};

export const createIssueTemplateBody = z
  .object({ name: z.string().trim().min(1).max(NAME_MAX), ...templateFields })
  .openapi("CreateQualityIssueTemplate");

export const updateIssueTemplateBody = z
  .object({
    name: z.string().trim().min(1).max(NAME_MAX).optional(),
    ...templateFields,
  })
  .openapi("UpdateQualityIssueTemplate");

// --- Issues ----------------------------------------------------------------

// Owner and due date go on the task: the NCR's own, or an action's sub-task.
const taskFields = {
  assigneeIds: z.array(z.string().min(1)).max(20).optional().openapi({
    description: "Members the new task is assigned to.",
  }),
  dueDate: z.string().datetime({ offset: true }).optional().openapi({
    description: "When the new task is due (ISO 8601).",
  }),
};

const issueFields = {
  source: z.enum(ISSUE_SOURCES).optional().openapi({
    description: "Where the problem came from (default internal).",
  }),
  severity: z.enum(ISSUE_SEVERITIES).optional().openapi({
    description: "minor (default), major or critical.",
  }),
  issueTypeId: z.string().min(1).nullable().optional().openapi({
    description: "A live NCR type of the workspace.",
  }),
  quantity: quantity.openapi({
    description: "Total quantity affected, when known.",
  }),
};

export const createIssueBody = z
  .object({
    templateId: z.string().min(1).optional().openapi({
      description:
        "An NCR template of the workspace: what the body leaves out (title, description, source, severity, type, the first material line) comes from it.",
    }),
    taskId: z.string().min(1).optional().openapi({
      description:
        "Attach the NCR to this existing task (one NCR per task). Leave it out to open a new task in projectId.",
    }),
    projectId: z.string().min(1).optional().openapi({
      description:
        "Project for a new NCR task; needs task:create there. Required without taskId.",
    }),
    title: z.string().trim().min(1).max(TITLE_MAX).optional().openapi({
      description: "The new task's title. Required without taskId.",
    }),
    description: z.string().max(TEXT_MAX).optional(),
    ...taskFields,
    ...issueFields,
    lines: z
      .array(
        z.object({
          itemId: z.string().min(1).nullable().optional(),
          lotId,
          description: z.string().trim().min(1).max(SHORT_MAX),
          lotOrSerial: z.string().trim().max(SHORT_MAX).nullable().optional(),
          quantity,
        }),
      )
      .max(20)
      .optional()
      .openapi({ description: "Affected material, each line undecided." }),
    actions: z
      .array(
        z.object({
          kind: z.enum(ACTION_KINDS),
          title: z.string().trim().min(1).max(TITLE_MAX),
        }),
      )
      .max(20)
      .optional()
      .openapi({
        description:
          "Required actions, opened as typed sub-tasks (needs task:create in the project).",
      }),
  })
  .openapi("CreateQualityIssue");

export const createFromInspectionBody = z
  .object({
    runId: z.string().min(1).openapi({
      description:
        "A completed inspection with failed items. One NCR per inspection: when one already exists it is returned instead.",
    }),
    projectId: z.string().min(1).optional().openapi({
      description:
        "Project for the NCR task; defaults to the checklist's follow-up project, else the inspection's project. Needs task:create there.",
    }),
    issueTypeId: issueFields.issueTypeId,
  })
  .openapi("CreateQualityIssueFromInspection");

export const updateIssueBody = z
  .object(issueFields)
  .openapi("UpdateQualityIssue");

export const closeIssueBody = z
  .object({ acknowledgedWarnings })
  .openapi("CloseQualityIssue");

export const reopenIssueBody = z
  .object({
    reason: z.string().trim().min(1).max(NOTE_MAX).openapi({
      description: "Why the NCR is reopened; kept in its history.",
    }),
    status: z.string().min(1).optional().openapi({
      description:
        "The open column (slug) the task goes back to; defaults to the project's first started column.",
    }),
  })
  .openapi("ReopenQualityIssue");

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();

export const listIssuesQuery = z.object({
  status: z.enum(["open", "closed"]).optional(),
  severity: z.enum(ISSUE_SEVERITIES).optional(),
  source: z.enum(ISSUE_SOURCES).optional(),
  issueTypeId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  itemId: z.string().min(1).optional().openapi({
    description: "Only NCRs with this item among their affected material.",
  }),
  supplierId: z.string().min(1).optional().openapi({
    description: "Only NCRs naming this supplier.",
  }),
  containment: z.enum(CONTAINMENT_STATES).optional(),
  q: z.string().trim().max(SHORT_MAX).optional().openapi({
    description: "Matches the number or the task title.",
  }),
  from: isoDate.openapi({
    description: "Opened on or after (YYYY-MM-DD, UTC).",
  }),
  to: isoDate.openapi({
    description: "Opened on or before (YYYY-MM-DD, UTC).",
  }),
  limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).optional(),
  cursor: z.string().min(1).optional().openapi({
    description: "The `nextCursor` of the previous page.",
  }),
});

// --- Lines -----------------------------------------------------------------

export const createLineBody = z
  .object({
    itemId: z.string().min(1).nullable().optional().openapi({
      description:
        "The affected item of the Items app (its current revision or any other). Needs item:read and the app on.",
    }),
    lotId,
    description: z.string().trim().min(1).max(SHORT_MAX).openapi({
      description: "What is affected (part, drawing, batch).",
    }),
    lotOrSerial: z.string().trim().max(SHORT_MAX).nullable().optional(),
    quantity,
    note: z.string().trim().max(NOTE_MAX).nullable().optional(),
  })
  .openapi("CreateQualityIssueLine");

export const updateLineBody = createLineBody
  .partial()
  .openapi("UpdateQualityIssueLine");

export const dispositionBody = z
  .object({
    disposition: z.enum(DISPOSITIONS).openapi({
      description:
        "The decision for this material. It moves no stock by itself. A lot named on the line is on hold while this is pending; use_as_is and concession release it; rework and repair keep it on hold until the rework is marked done; scrap and the returns reject it, or keep it on hold when they cover only a part of a batch. pending takes a decision back.",
    }),
    note: z.string().trim().max(NOTE_MAX).nullable().optional(),
  })
  .openapi("SetQualityDisposition");

export const reworkDoneBody = z
  .object({
    done: z.boolean().openapi({
      description:
        "true: the rework or repair is done and the line's lot is released. false: takes that back and holds the lot again.",
    }),
  })
  .openapi("SetQualityReworkDone");

// --- Links and actions -----------------------------------------------------

export const createLinkBody = z
  .discriminatedUnion("targetType", [
    z.object({
      targetType: z.literal("project"),
      projectId: z.string().min(1),
    }),
    z.object({
      targetType: z.literal("asset"),
      registerItemId: z.string().min(1),
    }),
    z.object({
      targetType: z.literal("inspection_run"),
      runId: z.string().min(1),
    }),
    z.object({
      targetType: z.literal("reference"),
      referenceKind: z.enum(REFERENCE_KINDS).openapi({
        description:
          "What the text stands for until its app exists: item, supplier, receipt_line, po_line, work_order_operation, lot, customer, so_line or other.",
      }),
      referenceText: z.string().trim().min(1).max(SHORT_MAX),
    }),
  ])
  .openapi("CreateQualityIssueLink", {
    description:
      "A typed link. Links to other tasks are record links (record-link routes, record type quality_issue).",
  });

export const createActionBody = z
  .object({
    kind: z.enum(ACTION_KINDS),
    taskId: z.string().min(1).optional().openapi({
      description:
        "Type an existing sub-task of the NCR's task. Leave it out to open a new sub-task (needs task:create).",
    }),
    title: z.string().trim().min(1).max(TITLE_MAX).optional().openapi({
      description: "The new sub-task's title. Required without taskId.",
    }),
    ...taskFields,
  })
  .openapi("CreateQualityAction");

export const updateActionBody = z
  .object({ kind: z.enum(ACTION_KINDS) })
  .openapi("UpdateQualityAction");

export const listActionsQuery = z.object({
  kind: z.enum(ACTION_KINDS).optional(),
  state: z.enum(["open", "done", "all"]).optional().openapi({
    description: "open (default), done or all.",
  }),
  assigneeId: z.string().min(1).optional().openapi({
    description: "Only actions assigned to this member; me is the caller.",
  }),
  limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).optional(),
});

// --- Gauges and calibration ------------------------------------------------

export const upsertGaugeBody = z
  .object({
    gaugeRole: z.enum(GAUGE_ROLES).optional().openapi({
      description: "working (default) or master (a reference standard).",
    }),
    calibrationIntervalDays: z.number().int().min(1).max(3650).optional(),
    ownerId: z.string().min(1).nullable().optional().openapi({
      description:
        "A workspace member who looks after the gauge; calibration tasks are assigned to them.",
    }),
  })
  .openapi("UpsertGauge");

const reading = z.object({
  label: z.string().trim().min(1).max(SHORT_MAX),
  nominal: z.number().finite().nullable().optional(),
  reading: z.number().finite().nullable().optional(),
  unit: z.string().trim().max(20).nullable().optional(),
});

export const recordCalibrationBody = z
  .object({
    calibratedAt: z.string().datetime({ offset: true }).openapi({
      description: "When it was calibrated (ISO 8601); never in the future.",
    }),
    result: z.enum(CALIBRATION_RESULTS),
    asFound: z.array(reading).max(MAX_READINGS).optional(),
    asLeft: z.array(reading).max(MAX_READINGS).optional(),
    standardUsed: z.string().trim().max(SHORT_MAX).nullable().optional(),
    temperature: z.number().finite().min(-100).max(200).nullable().optional(),
    humidity: z.number().finite().min(0).max(100).nullable().optional(),
    performedBy: z.string().min(1).nullable().optional().openapi({
      description: "The member who calibrated it; defaults to the caller.",
    }),
    performedByText: z
      .string()
      .trim()
      .max(SHORT_MAX)
      .nullable()
      .optional()
      .openapi({
        description: "An outside lab instead of a member.",
      }),
    taskId: z.string().min(1).nullable().optional().openapi({
      description:
        "The calibration task this record answers; must be linked to the gauge.",
    }),
    certificateAttachmentId: z.string().min(1).nullable().optional().openapi({
      description: "The certificate, an attachment on taskId.",
    }),
    note: z.string().trim().max(NOTE_MAX).nullable().optional(),
  })
  .openapi("RecordCalibration");

export const listGaugesQuery = z.object({
  status: z.enum(GAUGE_STATUSES).optional(),
  retired: z.enum(["true", "false"]).optional().openapi({
    description: "true lists only retired gauges; otherwise they are left out.",
  }),
  q: z.string().trim().max(SHORT_MAX).optional().openapi({
    description: "Matches the gauge number, the register code or name.",
  }),
});
