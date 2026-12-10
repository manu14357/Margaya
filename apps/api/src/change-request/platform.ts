// The change request feature's door to the shared platform frame: the app
// gate, numbering, record history and record clean-up. Everything in
// change-request/ goes through these names, so a change in a shared
// contract is fixed here once.

import type db from "../database";
import { registerSequence } from "../numbering/definitions";
import { takeNextNumber } from "../numbering/service";
import { recordEvent } from "../record-event";
import { removeRecordData } from "../record-link/service";
import {
  assertWorkspaceAppEnabled,
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  CHANGE_REQUEST_APP_KEY,
  CHANGE_REQUEST_RECORD_TYPE,
  CHANGE_REQUEST_SEQUENCE_KEY,
} from "./types";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

registerSequence({
  key: CHANGE_REQUEST_SEQUENCE_KEY,
  appKey: CHANGE_REQUEST_APP_KEY,
  prefix: "CR-",
  padding: 4,
});

/** Route middleware: 403 APP_DISABLED while the Items app is off. */
export const requireItemsApp = () =>
  requireWorkspaceApp(CHANGE_REQUEST_APP_KEY);

export function isItemsAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, CHANGE_REQUEST_APP_KEY);
}

/** For change requests reached through their task: 403 while the app is off. */
export function assertItemsAppOn(workspaceId: string): Promise<void> {
  return assertWorkspaceAppEnabled(workspaceId, CHANGE_REQUEST_APP_KEY);
}

/** The next change request number, inside `tx`. */
export function nextChangeRequestNumber(
  tx: Transaction,
  workspaceId: string,
): Promise<string> {
  return takeNextNumber(tx, {
    workspaceId,
    sequenceKey: CHANGE_REQUEST_SEQUENCE_KEY,
  });
}

/** One row of a change request's history. Never pass costs or prices. */
export function writeHistory(
  tx: Transaction,
  input: {
    workspaceId: string;
    changeRequestId: string;
    action: string;
    actorId: string | null;
    changes?: Record<string, unknown> | null;
  },
) {
  return recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: CHANGE_REQUEST_RECORD_TYPE,
    recordId: input.changeRequestId,
    action: input.action,
    actorId: input.actorId,
    changes: input.changes ?? null,
  });
}

/** Inside the delete's transaction: links, history, favourites, recents. */
export function removeChangeRequestPlatformData(
  tx: Transaction,
  input: { workspaceId: string; changeRequestId: string },
) {
  return removeRecordData(tx, {
    workspaceId: input.workspaceId,
    recordType: CHANGE_REQUEST_RECORD_TYPE,
    recordId: input.changeRequestId,
  });
}
