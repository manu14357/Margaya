import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import type { RecallEvent } from "../lot-trace/recalls";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import type { LotStatusEvent } from "./holds";
import {
  LOT_EVENTS,
  LOT_RECORD_TYPE,
  LOTS_CHANGED_EVENT,
  type LotsChangedEvent,
  RECALL_RECORD_TYPE,
} from "./types";

// The Lots app's realtime hint: LOTS_CHANGED with ids only, to members whose
// role grants lot:read.

void subscribeToEvent<LotsChangedEvent>(LOTS_CHANGED_EVENT, async (data) => {
  if (!data?.workspaceId) return;
  const hint = {
    type: "LOTS_CHANGED",
    workspaceId: data.workspaceId,
    // A recall can touch thousands; clients then refetch everything.
    ...(data.lotIds.length <= 100 ? { lotIds: data.lotIds } : {}),
  };
  const readers = await memberIdsWith(data.workspaceId, { lot: ["read"] });
  for (const userId of readers) broadcastToUser(userId, hint);
});

// Closing a recall changes no lot, but the recall list shows it.
for (const name of [LOT_EVENTS.recallOpened, LOT_EVENTS.recallClosed]) {
  void subscribeToEvent<RecallEvent>(name, async (data) => {
    if (!data?.workspaceId) return;
    const hint = { type: "LOTS_CHANGED", workspaceId: data.workspaceId };
    const readers = await memberIdsWith(data.workspaceId, { lot: ["read"] });
    for (const userId of readers) broadcastToUser(userId, hint);
  });
}

// Holding, rejecting and recalling lots is written to the audit log, with
// numbers and statuses only. A recall's holds are in its own entry.

void subscribeToEvent<LotStatusEvent>(
  LOT_EVENTS.statusChanged,
  async (data) => {
    if (!data?.workspaceId || !data.lotId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action: LOT_EVENTS.statusChanged,
        target: { type: LOT_RECORD_TYPE, id: data.lotId, label: data.number },
        metadata: { status: data.status, previousStatus: data.previousStatus },
        actor: { userId: data.userId },
      }),
    );
  },
);

for (const action of [
  LOT_EVENTS.recallOpened,
  LOT_EVENTS.recallClosed,
] as const satisfies readonly AuditAction[]) {
  void subscribeToEvent<RecallEvent>(action, async (data) => {
    if (!data?.workspaceId || !data.recallId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action,
        target: {
          type: RECALL_RECORD_TYPE,
          id: data.recallId,
          label: `${data.number} ${data.title}`,
        },
        metadata: { lots: data.lots },
        actor: { userId: data.userId },
      }),
    );
  });
}
