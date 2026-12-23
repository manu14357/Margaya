// The Quality app's only door to the shared platform frame: the app gate
// (workspace-app/), numbering (numbering/) and record history
// (record-event/). Links from an NCR to other tasks are record links
// (record-link/, recordType "quality_issue"), made through their own routes.
// Everything in quality/ goes through these names, so a change in a shared
// contract is fixed here once.

import type db from "../database";
import { takeNextNumber } from "../numbering/service";
import { recordEvent } from "../record-event";
import { removeRecordData } from "../record-link/service";
import {
  assertWorkspaceAppEnabled,
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const QUALITY_APP = "quality" as const;

/** Route middleware: 403 APP_DISABLED while the Quality app is off. */
export const requireQualityApp = () => requireWorkspaceApp(QUALITY_APP);

export function isQualityAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, QUALITY_APP);
}

/** For records reached by id: 403 APP_DISABLED while the app is off. */
export function assertQualityAppOn(workspaceId: string): Promise<void> {
  return assertWorkspaceAppEnabled(workspaceId, QUALITY_APP);
}

export const RECORD_TYPE = {
  issue: "quality_issue",
  gauge: "gauge",
} as const;

export const SEQUENCE = {
  issue: "quality_issue",
  gauge: "gauge",
} as const;

/** The next readable number of a workspace sequence, inside `tx`. */
export function nextNumber(
  tx: Transaction,
  workspaceId: string,
  sequenceKey: (typeof SEQUENCE)[keyof typeof SEQUENCE],
): Promise<string> {
  return takeNextNumber(tx, { workspaceId, sequenceKey });
}

/** One row of a record's history (who did what, with the changed fields). */
export function writeHistory(
  tx: Transaction,
  input: {
    workspaceId: string;
    recordType: (typeof RECORD_TYPE)[keyof typeof RECORD_TYPE];
    recordId: string;
    action: string;
    actorId: string | null;
    changes?: Record<string, unknown> | null;
  },
) {
  return recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: input.recordType,
    recordId: input.recordId,
    action: input.action,
    actorId: input.actorId,
    changes: input.changes ?? null,
  });
}

/**
 * Inside the transaction that deletes the record: drops its task links,
 * history, favourites and recent visits.
 */
export function removeRecordPlatformData(
  tx: Transaction,
  input: {
    workspaceId: string;
    recordType: (typeof RECORD_TYPE)[keyof typeof RECORD_TYPE];
    recordId: string;
  },
) {
  return removeRecordData(tx, input);
}
