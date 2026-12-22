import type { AppKey } from "@margaya/apps";

// Module events a workspace can tell whole groups about. Each topic names
// the app that must be on, and the right a person needs to read the record:
// a group member without it hears nothing.

export const NOTIFY_TOPICS = [
  "calibration_due",
  "maintenance_order",
  "work_order_completed",
] as const;
export type NotifyTopic = (typeof NOTIFY_TOPICS)[number];

export const MAX_NOTIFY_GROUPS = 10;

export const NOTIFY_TOPIC_RULES: Record<
  NotifyTopic,
  { appKey: AppKey; read: Record<string, readonly string[]> }
> = {
  calibration_due: { appKey: "quality", read: { gauge: ["read"] } },
  maintenance_order: { appKey: "maintenance", read: { maintenance: ["read"] } },
  work_order_completed: {
    appKey: "production",
    read: { work_order: ["read"] },
  },
};

export function isNotifyTopic(value: string): value is NotifyTopic {
  return (NOTIFY_TOPICS as readonly string[]).includes(value);
}
