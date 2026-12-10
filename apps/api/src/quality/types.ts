// The Quality app's vocabulary: enum-like values stored as checked text.

export const ISSUE_SOURCES = ["internal", "supplier", "customer"] as const;
export type IssueSource = (typeof ISSUE_SOURCES)[number];

export const ISSUE_SEVERITIES = ["minor", "major", "critical"] as const;
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];

/** pending is "not decided yet"; every other value is a final decision. */
export const DISPOSITIONS = [
  "pending",
  "use_as_is",
  "rework",
  "repair",
  "scrap",
  "return_to_supplier",
  "return_to_customer",
  "concession",
] as const;
export type Disposition = (typeof DISPOSITIONS)[number];
export const DECIDED_DISPOSITIONS = DISPOSITIONS.filter(
  (value): value is Exclude<Disposition, "pending"> => value !== "pending",
);

export const ACTION_KINDS = [
  "containment",
  "correction",
  "root_cause",
  "corrective",
  "preventive",
  "verification",
  "communication",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/** Link targets whose app exists in phase 1 (tasks are record links). */
export const LINK_TARGET_TYPES = [
  "project",
  "asset",
  "inspection_run",
  "reference",
] as const;
export type LinkTargetType = (typeof LINK_TARGET_TYPES)[number];

/**
 * What a text reference stands in for until its app arrives: items (phase
 * 2), suppliers, receipt and purchase lines (3), work order operations and
 * lots (4), customers and sales lines (5).
 */
export const REFERENCE_KINDS = [
  "item",
  "supplier",
  "receipt_line",
  "po_line",
  "work_order_operation",
  "lot",
  "customer",
  "so_line",
  "other",
] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

/**
 * not_needed: the issue has no containment action. uncontained: at least
 * one containment action is still open. contained: every containment
 * action is done (an action merely in progress does not count).
 */
export const CONTAINMENT_STATES = [
  "not_needed",
  "uncontained",
  "contained",
] as const;
export type ContainmentState = (typeof CONTAINMENT_STATES)[number];

export const GAUGE_ROLES = ["master", "working"] as const;
export type GaugeRole = (typeof GAUGE_ROLES)[number];

/**
 * Derived on read, never stored. pending: never calibrated. failed: the
 * newest calibration failed. overdue: past its due date. due_soon: due
 * within the workspace's warning window. in_calibration: good to use.
 */
export const GAUGE_STATUSES = [
  "pending",
  "in_calibration",
  "due_soon",
  "overdue",
  "failed",
] as const;
export type GaugeStatus = (typeof GAUGE_STATUSES)[number];

export const CALIBRATION_RESULTS = ["pass", "fail"] as const;
export type CalibrationResult = (typeof CALIBRATION_RESULTS)[number];

export const GAUGE_GATES = ["block", "warn"] as const;
export type GaugeGate = (typeof GAUGE_GATES)[number];

export type CalibrationReading = {
  label: string;
  nominal: number | null;
  reading: number | null;
  unit: string | null;
};

/** A rule's verdict: warnings can be acknowledged, blocks cannot. */
export type RuleFinding = {
  code: string;
  severity: "warn" | "block";
  message: string;
};
