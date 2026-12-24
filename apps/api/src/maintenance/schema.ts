import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { reportDay } from "./report-period";
import {
  FAILURE_MODE_TYPES,
  MAX_DEPARTMENT,
  MAX_DESCRIPTION,
  MAX_ESTIMATED_MINUTES,
  MAX_EXTRA_WORK_CENTERS,
  MAX_LEAD_DAYS,
  MAX_NAME,
  MAX_PARTS,
  MAX_PLAN_INTERVAL,
  MAX_PROCESS_WORK_CENTERS,
  ORDER_IMPACTS,
  ORDER_SEVERITIES,
  ORDER_SOURCES,
  ORDER_STATUSES,
  PLAN_FREQUENCIES,
  PROCESS_TYPES,
  SKILL_POLICIES,
  TIME_UNITS,
} from "./types";

const id = z.string().min(1).max(64);
const name = z.string().max(MAX_NAME * 2);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({ description: "A calendar date, YYYY-MM-DD." });
const instant = z.iso.datetime({ offset: true });
const title = z
  .string()
  .trim()
  .min(1, "Say what is wrong or what to do")
  .max(500);

export const workspaceIdParam = z.object({ workspaceId: z.string() });
export const idParam = z.object({ id: z.string() });
export const taskIdParam = z.object({ taskId: z.string() });
export const assetIdParam = z.object({ assetId: z.string() });

export const timeUnitSchema = z.enum(TIME_UNITS);
export const processTypeSchema = z.enum(PROCESS_TYPES).openapi({
  description:
    "process, assembly and inspection run on work centers; outside is done by a supplier and has none.",
});
export const skillPolicySchema = z.enum(SKILL_POLICIES).openapi({
  description:
    "What happens when the person lacks the process's skill: block (default) refuses, warn asks to acknowledge. Enforced once skills arrive.",
});
export const failureModeTypeSchema = z.enum(FAILURE_MODE_TYPES);
export const orderSourceSchema = z.enum(ORDER_SOURCES);
export const orderSeveritySchema = z.enum(ORDER_SEVERITIES);
export const orderImpactSchema = z.enum(ORDER_IMPACTS).openapi({
  description:
    "down takes its work centers down from the moment the order is raised until it is completed or cancelled; planned, impact and none are recorded only.",
});
export const orderStatusSchema = z.enum(ORDER_STATUSES).openapi({
  description:
    "Derived from the order's task: its column group, and whether someone is assigned before work starts.",
});
export const planFrequencySchema = z.enum(PLAN_FREQUENCIES);

export const planUsageSchema = z
  .object({
    meter: z.enum(["run_hours", "pieces"]).openapi({
      description:
        "run_hours: running time of the work center's machine, from machine signals. pieces: good and scrapped pieces reported at the work center.",
    }),
    every: z.number().int().min(1).max(1_000_000),
  })
  .openapi("MaintenancePlanUsage", {
    description:
      "Next to the calendar: an order once this much was used since the plan's last order, whichever comes first. Needs the plan's work center, or an asset on one. Null turns it off.",
  });

// --- work centers -----------------------------------------------------------

const workCenterFields = {
  name,
  description: z.string().max(MAX_DESCRIPTION).nullable().optional(),
  siteId: id.nullable().optional().openapi({
    description: "A site of the workspace; null for none.",
  }),
  assetId: id.nullable().optional().openapi({
    description:
      "The register asset this work center wraps (the machine). At most one work center per asset.",
  }),
  department: z.string().max(MAX_DEPARTMENT).nullable().optional(),
  defaultTimeUnit: timeUnitSchema.optional(),
  alwaysOn: z.boolean().optional().openapi({
    description: "Runs around the clock (lights-out).",
  }),
  processIds: z.array(id).max(MAX_PROCESS_WORK_CENTERS).optional().openapi({
    description: "Processes this work center can run.",
  }),
};

export const createWorkCenterBody = z
  .object(workCenterFields)
  .openapi("CreateWorkCenter");

export const updateWorkCenterBody = z
  .object({ ...workCenterFields, name: name.optional() })
  .openapi("UpdateWorkCenter");

export const listWorkCentersQuery = z.object({
  q: z.string().max(200).optional(),
  active: z.enum(["true", "false", "all"]).optional().openapi({
    description: "Active work centers by default; all for every one.",
  }),
  siteId: id.optional(),
});

export const importWorkCentersBody = z
  .object({
    csv: z.string().openapi({
      description:
        "The CSV text (UTF-8, at most 1 MB and 1,000 rows). Header row with name, and optionally description, department, asset_code, default_time_unit, always_on, active and processes (names separated by |).",
    }),
    dryRun: z.boolean().optional(),
  })
  .openapi("ImportWorkCenters");

// --- processes --------------------------------------------------------------

const processFields = {
  name,
  type: processTypeSchema.optional(),
  defaultTimeUnit: timeUnitSchema.optional(),
  requiresSkill: z.boolean().optional(),
  skillPolicy: skillPolicySchema.optional(),
  workCenterIds: z.array(id).max(MAX_PROCESS_WORK_CENTERS).optional(),
};

export const createProcessBody = z
  .object(processFields)
  .openapi("CreateProcess");

export const updateProcessBody = z
  .object({
    ...processFields,
    name: name.optional(),
    active: z.boolean().optional(),
  })
  .openapi("UpdateProcess");

// --- failure modes ----------------------------------------------------------

export const createFailureModeBody = z
  .object({ name, type: failureModeTypeSchema.optional() })
  .openapi("CreateFailureMode");

export const updateFailureModeBody = z
  .object({
    name: name.optional(),
    type: failureModeTypeSchema.optional(),
    active: z.boolean().optional(),
  })
  .openapi("UpdateFailureMode");

// --- settings ---------------------------------------------------------------

export const updateSettingsBody = z
  .object({
    requestProjectId: id.nullable().openapi({
      description:
        "The project floor requests create their orders in; null turns floor requests off.",
    }),
  })
  .openapi("UpdateMaintenanceSettings");

// --- orders -----------------------------------------------------------------

const orderFields = {
  source: orderSourceSchema.optional(),
  severity: orderSeveritySchema.optional(),
  impact: orderImpactSchema.optional(),
  takesOffline: z.boolean().optional(),
  workCenterId: id.nullable().optional(),
  extraWorkCenterIds: z.array(id).max(MAX_EXTRA_WORK_CENTERS).optional(),
  assetId: id.nullable().optional(),
  plannedStart: instant.nullable().optional(),
  plannedEnd: instant.nullable().optional(),
  suspectedFailureModeId: id.nullable().optional(),
};

export const createOrderBody = z
  .object({
    projectId: id.openapi({
      description: "The project the order's task is created in.",
    }),
    title,
    description: z.string().max(MAX_DESCRIPTION).optional(),
    priority: z
      .enum(["no-priority", "low", "medium", "high", "urgent"])
      .optional(),
    assigneeIds: z.array(id).max(10).optional(),
    dueDate: instant.optional(),
    ...orderFields,
  })
  .openapi("CreateMaintenanceOrder");

export const floorRequestBody = z
  .object({
    title,
    description: z.string().max(MAX_DESCRIPTION).optional(),
    workCenterId: id.nullable().optional(),
    assetId: id.nullable().optional(),
    impact: orderImpactSchema.optional(),
    suspectedFailureModeId: id.nullable().optional(),
  })
  .openapi("CreateMaintenanceRequest");

export const updateOrderBody = z
  .object({
    ...orderFields,
    actualStart: instant.nullable().optional(),
    actualEnd: instant.nullable().optional(),
    actualFailureModeId: id.nullable().optional(),
  })
  .openapi("UpdateMaintenanceOrder");

export const listOrdersQuery = z.object({
  status: z
    .enum(["active", "closed", "all", ...ORDER_STATUSES])
    .optional()
    .openapi({
      description:
        "active (default: not completed or cancelled), closed, all, or one status.",
    }),
  source: orderSourceSchema.optional(),
  impact: orderImpactSchema.optional(),
  workCenterId: id.optional(),
  assetId: id.optional(),
  planId: id.optional(),
  assigneeId: id.optional().openapi({
    description: "Only orders whose task this person is assigned to.",
  }),
  overdue: z.enum(["true"]).optional().openapi({
    description: "Only open orders whose due day has passed.",
  }),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

// --- plans ------------------------------------------------------------------

const planFields = {
  name,
  description: z.string().max(MAX_DESCRIPTION).nullable().optional(),
  projectId: id,
  workCenterId: id.nullable().optional(),
  assetId: id.nullable().optional(),
  checklistId: id.nullable().optional().openapi({
    description:
      "An inspection checklist of the plan's project; each order gets a pending run of it.",
  }),
  assigneeId: id.nullable().optional(),
  frequency: planFrequencySchema,
  interval: z.number().int().min(1).max(MAX_PLAN_INTERVAL).optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  skipNonWorkingDays: z.boolean().optional(),
  priority: z
    .enum(["no-priority", "low", "medium", "high", "urgent"])
    .optional(),
  estimatedMinutes: z
    .number()
    .int()
    .min(1)
    .max(MAX_ESTIMATED_MINUTES)
    .nullable()
    .optional(),
  takesOffline: z.boolean().optional(),
  leadDays: z.number().int().min(0).max(MAX_LEAD_DAYS).optional(),
  parts: z.string().max(MAX_PARTS).nullable().optional(),
  startDate: day.optional().openapi({
    description:
      "The first occurrence, today or later; left out, one interval from today.",
  }),
  usage: planUsageSchema.nullable().optional(),
};

export const createPlanBody = z
  .object(planFields)
  .openapi("CreateMaintenancePlan");

export const updatePlanBody = z
  .object({
    ...planFields,
    name: name.optional(),
    projectId: id.optional(),
    frequency: planFrequencySchema.optional(),
    active: z.boolean().optional(),
  })
  .openapi("UpdateMaintenancePlan");

export const listPlansQuery = z.object({
  active: z.enum(["true", "false", "all"]).optional(),
  workCenterId: id.optional(),
  assetId: id.optional(),
});

// --- KPIs and scoreboard ----------------------------------------------------

export const kpiQuery = z.object({
  from: reportDay.optional().openapi({
    description:
      "First day of the period; 30 days up to `to` by default. The period can be at most 2 years long.",
  }),
  to: reportDay.optional().openapi({
    description: "Last day of the period; today by default.",
  }),
  workCenterId: id.optional(),
});

export const oeeQuery = kpiQuery.extend({ siteId: id.optional() });

export const scoreboardQuery = z.object({
  workCenterId: id.optional(),
  siteId: id.optional(),
});
