import { subscribeToEvent } from "../events";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import { MACHINE_EVENTS, MACHINE_STATE_EVENT } from "./types";

// MACHINES_CHANGED tells open screens to read the machines again: no state,
// name or key in it. A hall full of machines changes many times a second, so
// a workspace hears at most one hint per window.

const WINDOW_MS = 1_500;
const waiting = new Set<string>();

async function hint(workspaceId: string) {
  const message = { type: "MACHINES_CHANGED", workspaceId };
  // The Maintenance screens, and the floor, which shows the state too.
  const [readers, floor] = await Promise.all([
    memberIdsWith(workspaceId, { work_center: ["read"] }),
    memberIdsWith(workspaceId, { work_order: ["read"] }),
  ]);
  for (const userId of new Set([...readers, ...floor])) {
    broadcastToUser(userId, message);
  }
}

function changed(data: { workspaceId?: string } | undefined) {
  const workspaceId = data?.workspaceId;
  if (!workspaceId || waiting.has(workspaceId)) return;
  waiting.add(workspaceId);
  setTimeout(() => {
    waiting.delete(workspaceId);
    hint(workspaceId).catch((error: unknown) => {
      console.error("machines: failed to tell open screens", error);
    });
  }, WINDOW_MS).unref();
}

for (const event of [MACHINE_STATE_EVENT, ...Object.values(MACHINE_EVENTS)]) {
  void subscribeToEvent<{ workspaceId?: string }>(event, async (data) =>
    changed(data),
  );
}
