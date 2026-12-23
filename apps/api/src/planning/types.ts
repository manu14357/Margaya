// The Planning app's names: events, record types and limits.

export const PLANNING_APP_KEY = "planning" as const;

export type PlanningRecordType =
  | "planning_run"
  | "planned_order"
  | "planning_action"
  | "demand_forecast"
  | "item_planning"
  | "planning_settings";

/** After any change open screens show; ids only, never a quantity. */
export const PLANNING_CHANGED_EVENT = "planning.changed" as const;
export type PlanningChangedEvent = {
  workspaceId: string;
  recordType: PlanningRecordType;
  recordId?: string | null;
};

/** For the audit log: who changed which settings. */
export const PLANNING_SETTINGS_EVENT = "planning.settings_updated" as const;
export type PlanningSettingsEvent = {
  workspaceId: string;
  userId: string;
  changed: string[];
};

/** A run that saved; counts only. */
export const PLANNING_RUN_EVENT = "planning.run_completed" as const;
export type PlanningRunEvent = {
  workspaceId: string;
  userId: string | null;
  runId: string;
  plannedOrders: number;
  actions: number;
};

/** People turned suggestions into orders or dismissed them; counts only. */
export const PLANNING_DECIDED_EVENT = "planning.actions_decided" as const;
export type PlanningDecidedEvent = {
  workspaceId: string;
  userId: string;
  decision: "applied" | "dismissed" | "reopened" | "converted";
  count: number;
};

/** Rows one request may act on. */
export const MAX_BULK = 200;
/** Rows a list answers with at most. */
export const MAX_ROWS = 500;
/** Weeks a grid shows at most. */
export const MAX_GRID_WEEKS = 52;
export const MAX_FORECAST_ROWS = 5_000;
export const MAX_FORECAST_BYTES = 2 * 1024 * 1024;
