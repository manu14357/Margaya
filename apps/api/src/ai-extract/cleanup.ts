import { and, eq, inArray, isNotNull, lt, ne, or } from "drizzle-orm";
import db from "../database";
import { documentReadingTable } from "../database/schema";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { deleteS3Keys } from "../storage/cleanup-assets";

// Hourly, on one instance at a time: documents don't stay longer than they
// are useful. What nobody finished goes after a month. A finished one loses
// its file and what was read after a week, when it can no longer be undone;
// its row stays and notices the same file next time.

const LEASE_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const UNFINISHED_DAYS = 30;
export const UNDO_DAYS = 7;
const BATCH = 500;

export async function cleanUpReadings(
  now: Date = new Date(),
): Promise<{ degraded: boolean; removed: number; emptied: number }> {
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const removed = await db
    .delete(documentReadingTable)
    .where(
      inArray(
        documentReadingTable.id,
        db
          .select({ id: documentReadingTable.id })
          .from(documentReadingTable)
          .where(
            and(
              ne(documentReadingTable.status, "done"),
              lt(documentReadingTable.updatedAt, before(UNFINISHED_DAYS)),
            ),
          )
          .limit(BATCH),
      ),
    )
    .returning({ objectKey: documentReadingTable.objectKey });
  const old = await db
    .select({
      id: documentReadingTable.id,
      objectKey: documentReadingTable.objectKey,
    })
    .from(documentReadingTable)
    .where(
      and(
        eq(documentReadingTable.status, "done"),
        lt(documentReadingTable.updatedAt, before(UNDO_DAYS)),
        or(
          isNotNull(documentReadingTable.objectKey),
          isNotNull(documentReadingTable.answer),
        ),
      ),
    )
    .limit(BATCH);
  const keys = [...removed, ...old].flatMap((row) => row.objectKey ?? []);
  const results = await deleteS3Keys(keys);
  if (old.length > 0) {
    await db
      .update(documentReadingTable)
      .set({
        objectKey: null,
        answer: null,
        pages: null,
        // The day the draft was made stays the day it was made.
        updatedAt: documentReadingTable.updatedAt,
      })
      .where(
        inArray(
          documentReadingTable.id,
          old.map((row) => row.id),
        ),
      );
  }
  return {
    degraded: results.some((result) => result.status === "rejected"),
    removed: removed.length,
    emptied: old.length,
  };
}

export function runReadingCleanup() {
  return withJobLease(
    "document-readings",
    () => cleanUpReadings(),
    () => ({ degraded: false, removed: 0, emptied: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}

/** The stored files of a workspace's readings, for its deletion. */
export async function readingObjectKeys(
  workspaceId: string,
): Promise<string[]> {
  const rows = await db
    .select({ objectKey: documentReadingTable.objectKey })
    .from(documentReadingTable)
    .where(
      and(
        eq(documentReadingTable.workspaceId, workspaceId),
        isNotNull(documentReadingTable.objectKey),
      ),
    );
  return rows.flatMap((row) => row.objectKey ?? []);
}
