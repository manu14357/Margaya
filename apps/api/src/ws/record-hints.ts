import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import type { UserBroadcastMessage } from "./broadcast-adapter";
import { broadcastToUser } from "./index";

// One way for an app's records to tell open screens that something changed.
// The hint names the workspace, the record type and the record id: never a
// field, a price, a cost or a person's details. Clients refetch through the
// routes, which check again.
//
// The audience is the members whose role grants one of `needs` (and who may
// see `projectId`, when the record lives in a project), worked out when the
// hint goes out. broadcastToUser fans out across API instances through Redis
// when it is configured.
//
// Bulk work (imports, a type switch, a recall, posting a long document) can
// change hundreds of records in a moment. The first hint of a kind goes out
// at once; the ones that follow within HINT_WINDOW_MS become one trailing
// hint, without a record id when they named more than one record. So a
// storm costs each person at most a few hints a second, and one audience
// query each.

export type Need = Record<string, readonly string[]>;

export type RecordHint = {
  workspaceId: string;
  /** The message type, e.g. "PRODUCTION_CHANGED". */
  type: string;
  recordType?: string | null;
  recordId?: string | null;
  /** The record's project: only members who may see it hear of it. */
  projectId?: string | null;
};

export const HINT_WINDOW_MS = 250;

type Window = {
  timer: ReturnType<typeof setTimeout>;
  pending: RecordHint[];
  needs: readonly Need[];
};

const windows = new Map<string, Window>();

function keyOf(hint: RecordHint, needs: readonly Need[]) {
  return [
    hint.workspaceId,
    hint.type,
    hint.projectId ?? "",
    JSON.stringify(needs),
  ].join("|");
}

/** One message for everything queued: ids survive only when they agree. */
export function mergeHints(first: RecordHint, hints: readonly RecordHint[]) {
  const sameType = hints.every((h) => h.recordType === first.recordType);
  const sameId =
    sameType &&
    hints.every((h) => (h.recordId ?? null) === (first.recordId ?? null));
  return message({
    ...first,
    recordType: sameType ? first.recordType : null,
    recordId: sameId ? first.recordId : null,
  });
}

function message(hint: RecordHint) {
  return {
    type: hint.type,
    workspaceId: hint.workspaceId,
    ...(hint.recordType ? { recordType: hint.recordType } : {}),
    ...(hint.recordType && hint.recordId ? { recordId: hint.recordId } : {}),
  };
}

async function audience(
  workspaceId: string,
  needs: readonly Need[],
  projectId?: string | null,
) {
  const ids = new Set<string>();
  for (const need of needs) {
    for (const id of await memberIdsWith(workspaceId, need)) ids.add(id);
  }
  const readers = [...ids];
  return projectId ? usersWhoCanSeeProject(projectId, readers) : readers;
}

async function send(
  hint: RecordHint,
  needs: readonly Need[],
  merged?: UserBroadcastMessage,
) {
  const body = merged ?? message(hint);
  for (const userId of await audience(
    hint.workspaceId,
    needs,
    hint.projectId,
  )) {
    broadcastToUser(userId, body);
  }
}

function close(key: string) {
  const window = windows.get(key);
  windows.delete(key);
  const first = window?.pending[0];
  if (!window || !first) return;
  const { pending, needs } = window;
  // The trailing hint opens the next window, so a long storm stays bounded.
  open(key, needs);
  send(first, needs, mergeHints(first, pending)).catch((error: unknown) => {
    console.error("realtime: a record hint failed", error);
  });
}

function open(key: string, needs: readonly Need[]) {
  const timer = setTimeout(() => close(key), HINT_WINDOW_MS);
  timer.unref?.();
  windows.set(key, { timer, pending: [], needs });
}

/**
 * Tells the members who may read the record that it changed. Resolves once
 * the hint has gone out, or has joined the window's trailing hint.
 */
export async function hintRecordReaders(
  hint: RecordHint,
  needs: Need | readonly Need[],
): Promise<void> {
  if (!hint.workspaceId) return;
  const list = (Array.isArray(needs) ? needs : [needs]) as readonly Need[];
  const key = keyOf(hint, list);
  const window = windows.get(key);
  if (window) {
    window.pending.push(hint);
    return;
  }
  open(key, list);
  await send(hint, list);
}

/** Sends every trailing hint now (tests, shutdown). */
export function flushRecordHints() {
  for (const [key, window] of [...windows]) {
    clearTimeout(window.timer);
    close(key);
    const reopened = windows.get(key);
    if (reopened) {
      clearTimeout(reopened.timer);
      windows.delete(key);
    }
  }
}

/** Drops every window and pending hint. */
export function clearRecordHints() {
  for (const { timer } of windows.values()) clearTimeout(timer);
  windows.clear();
}
