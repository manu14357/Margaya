// Contractors and partners (People app): people who work here without being
// members. Their contact details are people data: email and phone only for
// people:update, and never in an event, a hint or a webhook.

export const CONTRACTOR_RECORD_TYPE = "contractor" as const;

/** Ids and the name only; the audit log and webhooks read these. */
export const CONTRACTOR_EVENTS = {
  created: "contractor.created",
  updated: "contractor.updated",
  deleted: "contractor.deleted",
  skillChanged: "contractor.skill_changed",
  taskLinked: "contractor.task_linked",
  taskUnlinked: "contractor.task_unlinked",
} as const;

export const CONTRACTOR_KINDS = ["contractor", "partner"] as const;
export type ContractorKind = (typeof CONTRACTOR_KINDS)[number];

/** Why a contractor on a task needs a second look; data, never a block. */
export const CONTRACTOR_WARNINGS = [
  "inactive",
  "no_access_today",
  "no_access_planned",
] as const;
export type ContractorWarning = (typeof CONTRACTOR_WARNINGS)[number];

export const MAX_CONTRACTORS = 5_000;
export const MAX_CONTRACTOR_SKILLS = 200;
export const MAX_TASK_CONTRACTORS = 20;
export const MAX_NAME = 120;
export const MAX_NOTES = 5_000;

export const CONTRACTOR_NOT_FOUND = "Contractor not found in this workspace";
