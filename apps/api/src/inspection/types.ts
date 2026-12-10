// Inspection checklists (inspection/): the shapes stored as JSON in a
// checklist version and the enums of the run tables.

export const INSPECTION_ITEM_KINDS = [
  "pass_fail",
  "number",
  "text",
  "photo",
] as const;
export type InspectionItemKind = (typeof INSPECTION_ITEM_KINDS)[number];

export type InspectionItem = {
  /** Stable across versions, so results of one item can be compared. */
  id: string;
  kind: InspectionItemKind;
  label: string;
  help: string | null;
  required: boolean;
  /** pass_fail and number: a failed answer needs at least one photo. */
  photoOnFail: boolean;
  /** pass_fail and number: a failed answer fails the whole inspection. */
  critical: boolean;
  /** pass_fail and number: share of the score; 0 keeps it out of the score. */
  weight: number;
  /** number: the accepted range (inclusive); a value outside it fails. */
  min: number | null;
  max: number | null;
  unit: string | null;
  /**
   * number, Quality app: the drawing's nominal and its tolerances (both
   * zero or positive). When set, min and max are derived from them
   * (nominal - tolMinus, nominal + tolPlus). Absent on older versions.
   */
  nominal?: number | null;
  tolPlus?: number | null;
  tolMinus?: number | null;
};

export type InspectionSection = {
  id: string;
  title: string;
  items: InspectionItem[];
};

export const INSPECTION_RUN_STATUSES = [
  "pending",
  "in_progress",
  "completed",
] as const;
export type InspectionRunStatus = (typeof INSPECTION_RUN_STATUSES)[number];

export const INSPECTION_OUTCOMES = ["pass", "fail"] as const;
export type InspectionOutcome = (typeof INSPECTION_OUTCOMES)[number];

/** What a person picks for a pass/fail item (or N/A for a number item). */
export const INSPECTION_RESULTS = ["pass", "fail", "na"] as const;
export type InspectionResult = (typeof INSPECTION_RESULTS)[number];

/**
 * off: failed items never open tasks. manual: each failed item offers a
 * one-tap follow-up. auto: completing the inspection opens one for every
 * failed item that has none.
 */
export const INSPECTION_FOLLOW_UP_MODES = ["off", "manual", "auto"] as const;
export type InspectionFollowUpMode =
  (typeof INSPECTION_FOLLOW_UP_MODES)[number];

/** The values one answer holds; also an amendment's before and after. */
export type InspectionAnswerValues = {
  result: InspectionResult | null;
  numberValue: number | null;
  textValue: string | null;
  photoIds: string[];
  comment: string | null;
};
