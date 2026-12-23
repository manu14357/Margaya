/** How sure a proposal is; low ones are marked for the person. */
export const CONFIDENCE = ["high", "medium", "low"] as const;

export const MAX_DRAFT_TEXT = 20_000;

/** What a fact says; the web words each in the reader's language. */
export const FACT_KEYS = [
  // Shift handover.
  "output",
  "operation_finished",
  "stop",
  "machine_down",
  "request_open",
  "ncr_opened",
  "order_raised",
  // Control chart.
  "chart",
  "signal_outside",
  "signal_run",
  "signal_spread",
  "capability",
  "no_signal",
  "few_readings",
  "plan_revised",
  "calibrated",
  "maintenance_done",
  "method_changed",
  // OEE.
  "oee_total",
  "oee_before",
  "oee_center",
  "stop_reason",
  "downtime_order",
  // A machine's life.
  "machine",
  "machine_period",
  "machine_before",
  "failure_mode",
  "past_order",
  "next_planned",
] as const;
export type FactKey = (typeof FACT_KEYS)[number];

export const FACT_RECORD_TYPES = [
  "work_order",
  "maintenance_order",
  "maintenance_plan",
  "quality_issue",
  "work_center",
  "inspection_lot",
  "inspection_plan",
  "gauge",
  "item",
] as const;
export type FactRecordType = (typeof FACT_RECORD_TYPES)[number];
