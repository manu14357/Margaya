import { publishEvent } from "../events";
import type { ImportRunKind, ImportRunStatus } from "./types";

// `import.status_changed` tells the requester's own sessions that a run
// moved on, so the dialog and its toast follow it. Internal only: never an
// activity, notification or webhook.

export const IMPORT_STATUS_CHANGED = "import.status_changed";

export type ImportStatusEvent = {
  runId: string;
  workspaceId: string;
  projectId: string;
  /** The requester; null once their account is gone. */
  userId: string | null;
  kind: ImportRunKind;
  dryRun: boolean;
  status: ImportRunStatus;
};

export async function publishImportStatus(
  run: {
    id: string;
    workspaceId: string;
    projectId: string;
    requestedBy: string | null;
    kind: ImportRunKind;
    dryRun: boolean;
  },
  status: ImportRunStatus,
): Promise<void> {
  const event: ImportStatusEvent = {
    runId: run.id,
    workspaceId: run.workspaceId,
    projectId: run.projectId,
    userId: run.requestedBy,
    kind: run.kind,
    dryRun: run.dryRun,
    status,
  };
  await publishEvent(IMPORT_STATUS_CHANGED, event);
}
