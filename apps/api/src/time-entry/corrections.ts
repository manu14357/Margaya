import { eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type db from "../database";
import { timeEntryTable } from "../database/schema";

// Approved time is never rewritten. A correction is an entry of its own that
// carries only the difference: it points at the entry it corrects, starts and
// ends where that one starts, and its duration may be below zero. Summing
// durations is therefore always right. What prices time prices the corrected
// entry once, with its corrections in it (`correctedSeconds`).

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const CORRECTION_FIXED =
  "This is a correction. Change the entry it corrects instead.";

// Nested, so a query on one table keeps the table's name in front of them.
const own = sql`${timeEntryTable.duration}`;
const ownId = sql`${timeEntryTable.id}`;

/** SQL: what an entry comes to with its corrections, in seconds. */
export const correctedSeconds = sql<number>`(coalesce(${own}, 0) + coalesce((
  select sum("correction"."duration") from ${timeEntryTable} as "correction"
  where "correction"."corrects_id" = ${ownId}
), 0))::int`;

/** SQL: an entry someone made, not a correction of one. */
export const notCorrection = isNull(timeEntryTable.correctsId);

export function assertNotCorrection(entry: { correctsId: string | null }) {
  if (entry.correctsId) {
    throw new HTTPException(409, { message: CORRECTION_FIXED });
  }
}

/** New times of an entry, or its delete, make its corrections void. */
export function dropCorrections(tx: Transaction, timeEntryId: string) {
  return tx
    .delete(timeEntryTable)
    .where(eq(timeEntryTable.correctsId, timeEntryId));
}
