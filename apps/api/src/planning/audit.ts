import type { AuditAction } from "../audit-log/actions";
import type { AuditInput } from "../audit-log/record";
import { PLANNING_DECIDED_EVENT, PLANNING_SETTINGS_EVENT } from "./types";

// Audit entries for the Planning app, registered with the other event
// mappers in audit-log/capture-events.ts: which settings changed, and how
// many suggestions people applied or dismissed. Runs are on the Runs tab.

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

export const PLANNING_AUDIT_EVENTS: Record<string, Mapper> = {
  [PLANNING_SETTINGS_EVENT]: entry("planning.settings_changed", (data) => ({
    changed: Array.isArray(data.changed) ? data.changed : [],
  })),
  [PLANNING_DECIDED_EVENT]: entry("planning.actions_decided", (data) => ({
    decision: str(data.decision),
    count: Number(data.count) || 0,
  })),
};
