// The Maintenance app's vocabulary. Work centers and processes are the
// places and kinds of work; a maintenance order is a task with a side record;
// a plan creates orders on a calendar. Rates never live here: work-center
// rates are rows of the Costing app's `cost_rate` table.

export const MAINTENANCE_APP_KEY = "maintenance" as const;

export const TIME_UNITS = ["minutes", "hours"] as const;
export type TimeUnit = (typeof TIME_UNITS)[number];

export const PROCESS_TYPES = [
  "process",
  "assembly",
  "inspection",
  "outside",
] as const;
export type ProcessType = (typeof PROCESS_TYPES)[number];

/**
 * What happens when the person doing the work lacks the process's skill.
 * Block is the default (house rule 11); skills arrive with People (phase 5),
 * so nothing enforces it yet.
 */
export const SKILL_POLICIES = ["block", "warn"] as const;
export type SkillPolicy = (typeof SKILL_POLICIES)[number];

export const FAILURE_MODE_TYPES = [
  "maintenance",
  "quality",
  "operations",
  "other",
] as const;
export type FailureModeType = (typeof FAILURE_MODE_TYPES)[number];

export const ORDER_SOURCES = ["reactive", "scheduled", "quality"] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

export const ORDER_SEVERITIES = [
  "preventive",
  "operator_performed",
  "support_required",
  "oem_required",
] as const;
export type OrderSeverity = (typeof ORDER_SEVERITIES)[number];

/**
 * How the order affects its work centers. "down" marks them down from the
 * moment the order is raised until it is completed or cancelled.
 */
export const ORDER_IMPACTS = ["down", "planned", "impact", "none"] as const;
export type OrderImpact = (typeof ORDER_IMPACTS)[number];

/**
 * Derived from the order's task: its column group, and whether anyone is
 * assigned while it has not started.
 */
export const ORDER_STATUSES = [
  "open",
  "assigned",
  "in_progress",
  "completed",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PLAN_FREQUENCIES = [
  "daily",
  "weekly",
  "monthly",
  "quarterly",
  "yearly",
] as const;
export type PlanFrequency = (typeof PLAN_FREQUENCIES)[number];

export const MAX_NAME = 120;
export const MAX_CODE = 40;
export const MAX_DESCRIPTION = 4000;
export const MAX_DEPARTMENT = 120;
export const MAX_PARTS = 4000;
export const MAX_EXTRA_WORK_CENTERS = 10;
export const MAX_PROCESS_WORK_CENTERS = 100;
export const MAX_PLAN_INTERVAL = 365;
export const MAX_LEAD_DAYS = 90;
export const MAX_ESTIMATED_MINUTES = 7 * 24 * 60;
export const MAX_WORK_CENTERS_PER_WORKSPACE = 5000;
export const MAX_IMPORT_ROWS = 1000;
/** Occurrences one plan may create in one pass; the next pass goes on. */
export const MAX_CATCH_UP_PER_RUN = 50;
/** "Due soon" on the backlog and the scoreboard: the next seven days. */
export const DUE_SOON_DAYS = 7;
/** Reactive orders counted as "unplanned" on the scoreboard. */
export const UNPLANNED_WINDOW_DAYS = 30;
