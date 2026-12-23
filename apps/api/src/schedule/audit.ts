import type { AuditAction } from "../audit-log/actions";
import type { AuditInput } from "../audit-log/record";
import { CALENDAR_CHANGED_EVENT } from "../calendar/changed";
import { SCHEDULE_PUBLISHED_EVENT, SCHEDULE_SETTINGS_EVENT } from "./types";

// Audit entries for the Scheduling app, registered with the other event
// mappers in audit-log/capture-events.ts: which settings and hours changed,
// and who gave the floor its sequence. Plans themselves are no news.

type Mapper = (data: Record<string, unknown>) => Promise<AuditInput | null>;

const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

const entry =
  (
    action: AuditAction,
    metadata: (data: Record<string, unknown>) => Record<string, unknown>,
  ): Mapper =>
  async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return null;
    return {
      workspaceId,
      action,
      target: { type: "workspace", id: workspaceId, label: null },
      metadata: metadata(data),
      actor: { userId: str(data.userId) },
    };
  };

const changed = (data: Record<string, unknown>) =>
  Array.isArray(data.changed) ? data.changed : [];

export const SCHEDULE_AUDIT_EVENTS: Record<string, Mapper> = {
  [SCHEDULE_SETTINGS_EVENT]: entry("schedule.settings_changed", (data) => ({
    changed: changed(data),
  })),
  [CALENDAR_CHANGED_EVENT]: entry("schedule.calendar_changed", (data) => ({
    changed: changed(data),
    siteId: str(data.siteId),
  })),
  [SCHEDULE_PUBLISHED_EVENT]: entry("schedule.published", (data) => ({
    workCenters: Number(data.workCenters) || 0,
    operations: Number(data.operations) || 0,
  })),
};
