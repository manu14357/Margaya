import {
  and,
  eq,
  gt,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type db from "../database";
import { projectTable, taskTable, timeEntryTable } from "../database/schema";

// What time may be, when somebody enters or changes it for another person or
// for a machine: over, a shift at most, and not twice at the same moment.

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const MAX_ENTERED_HOURS = 24;

export const tooLong = (start: Date, end: Date) =>
  end.getTime() - start.getTime() > MAX_ENTERED_HOURS * 60 * 60 * 1000;

/**
 * Whether the person (or the machine of the work center) already has time in
 * this stretch. Two changes for the same one wait for each other here. The
 * other time may be in a project the caller can't see: never name it.
 */
export async function hasTimeWithin(
  tx: Transaction,
  input: {
    workspaceId: string;
    whose: { userId: string } | { workCenterId: string };
    start: Date;
    end: Date;
    /** The entry that is being changed. */
    exceptIds?: readonly string[];
  },
): Promise<boolean> {
  const { whose, start, end, exceptIds = [] } = input;
  const key = "userId" in whose ? whose.userId : whose.workCenterId;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`entered_time:${key}`}))`,
  );
  const theirs: SQL | undefined =
    "userId" in whose
      ? and(
          eq(timeEntryTable.userId, whose.userId),
          or(
            isNull(timeEntryTable.workKind),
            ne(timeEntryTable.workKind, "machine"),
          ),
        )
      : and(
          eq(timeEntryTable.workCenterId, whose.workCenterId),
          eq(timeEntryTable.workKind, "machine"),
        );
  const [other] = await tx
    .select({ id: timeEntryTable.id })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(projectTable.workspaceId, input.workspaceId),
        theirs,
        exceptIds.length > 0
          ? notInArray(timeEntryTable.id, [...exceptIds])
          : undefined,
        isNull(timeEntryTable.correctsId),
        lt(timeEntryTable.startTime, end),
        or(isNull(timeEntryTable.endTime), gt(timeEntryTable.endTime, start)),
      ),
    )
    .limit(1);
  return Boolean(other);
}
