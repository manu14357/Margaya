import { subscribeToEvent } from "../events";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import { HintThrottle } from "../ws/hint-throttle";
import { MACHINE_EVENTS, MACHINE_STATE_EVENT } from "./types";

// MACHINES_CHANGED tells open screens to read the machines again: no state,
// name or key in it. A hall full of machines changes many times a second, so
// a workspace hears the first change at once and then at most one hint per
// window (ws/hint-throttle.ts: a leading and a trailing send).

const WINDOW_MS = 1_500;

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

const throttle = new HintThrottle<string>(WINDOW_MS, (workspaceId) => {
  hint(workspaceId).catch((error: unknown) => {
    console.error("machines: failed to tell open screens", error);
  });
});

function changed(data: { workspaceId?: string } | undefined) {
  if (data?.workspaceId) throttle.push(data.workspaceId, data.workspaceId);
}

for (const event of [MACHINE_STATE_EVENT, ...Object.values(MACHINE_EVENTS)]) {
  void subscribeToEvent<{ workspaceId?: string }>(event, async (data) =>
    changed(data),
  );
}
