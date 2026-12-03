import { subscribeToEvent } from "../events";
import { broadcastToUser } from "../ws";
import { IMPORT_STATUS_CHANGED, type ImportStatusEvent } from "./events";

// The requester's user socket learns about progress and the end of a run,
// whichever instance runs it: user broadcasts fan out through the Redis
// adapter when it is configured and stay local otherwise. Ids only.
subscribeToEvent<ImportStatusEvent>(IMPORT_STATUS_CHANGED, async (data) => {
  if (!data.userId) return;
  broadcastToUser(data.userId, {
    type: "IMPORT_UPDATED",
    workspaceId: data.workspaceId,
    projectId: data.projectId,
    runId: data.runId,
    kind: data.kind,
    dryRun: data.dryRun,
    status: data.status,
  });
});
