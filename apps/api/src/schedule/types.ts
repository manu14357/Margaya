// The Scheduling app's names, shared by the schedule and calendar folders.

export const SCHEDULING_APP_KEY = "scheduling" as const;

export type ScheduleRecordType = "schedule" | "calendar" | "staffing";

export const SCHEDULE_CHANGED_EVENT = "schedule.changed" as const;

/** Published after any change open screens show; ids only, never a person's details. */
export type ScheduleChangedEvent = {
  workspaceId: string;
  recordType: ScheduleRecordType;
  recordId: string;
  /** Who can't see this project hears nothing. */
  projectId?: string | null;
};

/** For the audit log: who changed which settings, and who published. */
export const SCHEDULE_SETTINGS_EVENT = "schedule.settings_updated" as const;
export type ScheduleSettingsEvent = {
  workspaceId: string;
  userId: string;
  changed: string[];
};
export const SCHEDULE_PUBLISHED_EVENT = "schedule.published" as const;
export type SchedulePublishedEvent = {
  workspaceId: string;
  userId: string;
  workCenters: number;
  operations: number;
};

/** What notifications, webhooks and rules hear about. */
export const SCHEDULE_EVENTS = {
  orderLate: "work_order.late",
  orderBackOnTime: "work_order.back_on_time",
} as const;
