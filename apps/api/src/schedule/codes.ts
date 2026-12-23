// Codes the schedule stores and answers with. The app puts them into words.

/** Where a work center's hours come from, the first that applies. */
export const HOURS_SOURCES = [
  "always_on",
  // Shifts chosen for the work center itself.
  "own_shifts",
  "site_shifts",
  "site_calendar",
  "workspace",
] as const;
export type HoursSource = (typeof HOURS_SOURCES)[number];

/** What made the plan older than the facts. */
export const STALE_REASONS = [
  "order",
  "progress",
  "calendar",
  "people",
  "maintenance",
  "machine",
  "material",
  "settings",
] as const;
export type StaleReason = (typeof STALE_REASONS)[number];

export const RUN_TRIGGERS = ["person", "change", "nightly"] as const;
export type RunTrigger = (typeof RUN_TRIGGERS)[number];

/** What is odd about putting somebody somewhere; it warns, never blocks. */
export const STAFFING_WARNINGS = [
  "away",
  "no_skill",
  "other_shift",
  "too_many_hours",
  "closed_day",
] as const;
export type StaffingWarning = (typeof STAFFING_WARNINGS)[number];
