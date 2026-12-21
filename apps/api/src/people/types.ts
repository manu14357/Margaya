// The People app's names, shared by the people, skill, attendance and
// time-week folders.

export const PEOPLE_APP_KEY = "people" as const;

/** What a realtime hint is about; none of them carries a person's details. */
export type PeopleRecordType =
  | "people"
  | "absence"
  | "skill"
  | "attendance"
  | "time_week"
  | "contractor"
  | "suggestion";

export const PEOPLE_CHANGED_EVENT = "people.changed" as const;

/** Published after any change open screens show; ids only, never a person's details. */
export type PeopleChangedEvent = {
  workspaceId: string;
  recordType: PeopleRecordType;
  recordId: string;
  /** Who can't see this project hears nothing. */
  projectId?: string | null;
};

/** What notifications, webhooks and rules hear about. */
export const PEOPLE_EVENTS = {
  skillExpiring: "member_skill.expiring",
  weekSubmitted: "time_week.submitted",
  weekApproved: "time_week.approved",
  weekReopened: "time_week.reopened",
} as const;

/** For the audit log and webhooks; ids, names and days only, never why. */
export const PEOPLE_RECORD_EVENTS = {
  personUpdated: "person.updated",
  personImported: "person.imported",
  departmentChanged: "department.changed",
  shiftChanged: "shift.changed",
  settingsChanged: "people.settings_changed",
  absenceCreated: "member_absence.created",
  absenceUpdated: "member_absence.updated",
  absenceDeleted: "member_absence.deleted",
  skillChanged: "skill.changed",
  skillGranted: "member_skill.granted",
  skillUpdated: "member_skill.updated",
  skillRemoved: "member_skill.removed",
  skillPassGranted: "skill_pass.granted",
} as const;

// Record types for history, files, search and task links.
export const PERSON_RECORD_TYPE = "person" as const;
export const SKILL_RECORD_TYPE = "skill" as const;
export const MEMBER_SKILL_RECORD_TYPE = "member_skill" as const;

export const MAX_NAME = 120;
export const MAX_PRIVATE_NOTES = 5_000;
export const MAX_DEPARTMENTS = 500;
export const MAX_MEMBER_FIELDS = 50;
export const MAX_FIELD_OPTIONS = 100;
export const MAX_FIELD_TEXT = 1_000;
export const MAX_SHIFTS = 200;
/** The longest single absence, in days. */
export const MAX_ABSENCE_DAYS = 366;
/** The longest stretch a calendar asks for at once, in days. */
export const MAX_RANGE_DAYS = 366;
export const MAX_IMPORT_ROWS = 5_000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export const PERSON_NOT_FOUND = "Person not found in this workspace";
