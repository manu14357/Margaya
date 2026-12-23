// The Items app's door to the shared platform frame: the app gate, the
// numbering service, record history and the clean-up of a deleted record's
// platform data. Everything in item/ goes through these names, so a change
// in a shared contract is fixed here once.

import type db from "../database";
import { registerSequence } from "../numbering/definitions";
import { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
import { recordEvent } from "../record-event";
import { removeRecordData } from "../record-link/service";
import {
  assertWorkspaceAppEnabled,
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import { ITEM_RECORD_TYPE, ITEM_SEQUENCE_KEY, ITEMS_APP_KEY } from "./types";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// New item numbers: IT-00001, IT-00002, ... (prefix and padding editable in
// the numbering settings while the app is on).
registerSequence({
  key: ITEM_SEQUENCE_KEY,
  appKey: ITEMS_APP_KEY,
  prefix: "IT-",
  padding: 5,
});

/** Route middleware: 403 APP_DISABLED while the Items app is off. */
export const requireItemsApp = () => requireWorkspaceApp(ITEMS_APP_KEY);

export function isItemsAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, ITEMS_APP_KEY);
}

/** For items reached indirectly (from a task): 403 while the app is off. */
export function assertItemsAppOn(workspaceId: string): Promise<void> {
  return assertWorkspaceAppEnabled(workspaceId, ITEMS_APP_KEY);
}

/** The next item number, inside `tx`. */
export function nextItemNumber(
  tx: Transaction,
  workspaceId: string,
): Promise<string> {
  return takeNextNumber(tx, { workspaceId, sequenceKey: ITEM_SEQUENCE_KEY });
}

/** After saving a typed number: moves the counter past it, never down. */
export function raiseItemNumber(
  tx: Transaction,
  workspaceId: string,
  number: string,
): Promise<void> {
  return raiseSequencePastNumber(tx, {
    workspaceId,
    sequenceKey: ITEM_SEQUENCE_KEY,
    number,
  });
}

/** One row of an item's history. Never pass costs or prices. */
export function writeItemHistory(
  tx: Transaction,
  input: {
    workspaceId: string;
    itemId: string;
    action: string;
    actorId: string | null;
    changes?: Record<string, unknown> | null;
  },
) {
  return recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: ITEM_RECORD_TYPE,
    recordId: input.itemId,
    action: input.action,
    actorId: input.actorId,
    changes: input.changes ?? null,
  });
}

/** Inside the delete's transaction: links, history, favourites, recents. */
export function removeItemPlatformData(
  tx: Transaction,
  input: { workspaceId: string; itemId: string },
) {
  return removeRecordData(tx, {
    workspaceId: input.workspaceId,
    recordType: ITEM_RECORD_TYPE,
    recordId: input.itemId,
  });
}
