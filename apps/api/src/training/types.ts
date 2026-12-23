// The Training app's names. Courses, assignments and completions; scores
// never leave through an event, a hint, a notice or a webhook.

export const TRAINING_APP_KEY = "training" as const;

export const TRAINING_CHANGED_EVENT = "training.changed" as const;

export type TrainingRecordType = "course" | "assignment" | "completion";

/** Published after any change open screens show: ids only. */
export type TrainingChangedEvent = {
  workspaceId: string;
  recordType: TrainingRecordType;
  recordId: string;
};

/** For the audit log, webhooks and rules: ids, titles and days, no score. */
export const TRAINING_EVENTS = {
  courseCreated: "training_course.created",
  courseUpdated: "training_course.updated",
  courseStatusChanged: "training_course.status_changed",
  courseDeleted: "training_course.deleted",
  assigned: "training.assigned",
  unassigned: "training.unassigned",
  completed: "training.completed",
  completionRemoved: "training.completion_removed",
} as const;

export const COURSE_RECORD_TYPE = "training_course" as const;

export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 4_000;
export const MAX_PAGES = 30;
export const MAX_QUESTIONS = 100;
export const MAX_OPTIONS = 10;
export const MAX_PROMPT = 1_000;
export const MAX_OPTION_TEXT = 500;
export const MAX_NOTE = 1_000;
export const MAX_COURSES = 2_000;
export const MAX_TARGETS = 200;
/** Days before the due day that "due soon" goes out. */
export const DUE_SOON_DAYS = 3;

export const COURSE_NOT_FOUND = "Course not found in this workspace";
export const ASSIGNMENT_NOT_FOUND = "Assignment not found in this workspace";
export const COMPLETION_NOT_FOUND = "Completion not found in this workspace";
