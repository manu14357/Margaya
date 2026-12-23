import { eq } from "drizzle-orm";
import type { AuditAction } from "../audit-log/actions";
import type { AuditInput } from "../audit-log/record";
import db from "../database";
import { workCenterTable } from "../database/schema";
import { MACHINE_EVENTS } from "./types";

// Audit entries for machines: who added, changed, turned off or removed one,
// who replaced its key and who decided about running time. Never the key or
// its first characters. The states themselves have their own log.

type EventData = Record<string, unknown>;
type Mapper = (data: EventData) => Promise<AuditInput | null>;

const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

async function workCenterName(id: string | null) {
  if (!id) return null;
  const [row] = await db
    .select({ name: workCenterTable.name })
    .from(workCenterTable)
    .where(eq(workCenterTable.id, id));
  return row?.name ?? null;
}

function sourceEntry(action: AuditAction): Mapper {
  return async (data) => {
    const workspaceId = str(data.workspaceId);
    const sourceId = str(data.sourceId);
    if (!workspaceId || !sourceId) return null;
    const workCenterId = str(data.workCenterId);
    return {
      workspaceId,
      action,
      target: { type: "machine_source", id: sourceId, label: str(data.name) },
      metadata: {
        workCenterId,
        workCenter: await workCenterName(workCenterId),
        ...(Array.isArray(data.changed) && { changed: data.changed }),
      },
      actor: { userId: str(data.userId) },
    };
  };
}

export const MACHINE_AUDIT_EVENTS: Record<string, Mapper> = {
  [MACHINE_EVENTS.sourceCreated]: sourceEntry("machine.source_created"),
  [MACHINE_EVENTS.sourceUpdated]: sourceEntry("machine.source_updated"),
  [MACHINE_EVENTS.keyReplaced]: sourceEntry("machine.source_key_replaced"),
  [MACHINE_EVENTS.sourceDeleted]: sourceEntry("machine.source_deleted"),
  [MACHINE_EVENTS.timeDecided]: async (data) => {
    const workspaceId = str(data.workspaceId);
    const machineTimeId = str(data.machineTimeId);
    if (!workspaceId || !machineTimeId) return null;
    const workCenterId = str(data.workCenterId);
    return {
      workspaceId,
      action: "machine.time_decided",
      target: {
        type: "machine_time",
        id: machineTimeId,
        label: await workCenterName(workCenterId),
      },
      metadata: { workCenterId, status: str(data.status) },
      actor: { userId: str(data.userId) },
    };
  },
};
