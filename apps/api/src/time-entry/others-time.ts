import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import type db from "../database";
import {
  projectTable,
  taskTable,
  timeEntryTable,
  userTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { notifySystem } from "../notification/system";
import { recordEvent } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import type { PostingContext } from "../utils/posting";
import { TIME_ENTRY_NOT_FOUND } from "./access";
import { hasTimeWithin, MAX_ENTERED_HOURS, tooLong } from "./limits";

// Hours somebody changes or deletes for another person, or for a machine.
// They follow the limits of entering them (production-floor/earlier-work.ts)
// and leave a trace: on the work order, or in the audit log for time on any
// other task. The person hears of it. Times only, never a note, pay or cost.

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Range = { startTime: Date; endTime: Date | null };

export const TIME_CHANGED_NOTICE = "time_entry_changed";
export const TIME_DELETED_NOTICE = "time_entry_deleted";

const sameTime = (a: Range, b: Range) =>
  a.startTime.getTime() === b.startTime.getTime() &&
  a.endTime?.getTime() === b.endTime?.getTime();

/** The entry as it is now, held until it changed or went, and whose it is. */
export async function lockOthersTime(tx: Transaction, entryId: string) {
  const [entry] = await tx
    .select()
    .from(timeEntryTable)
    .where(eq(timeEntryTable.id, entryId))
    .for("update");
  if (!entry) throw new HTTPException(404, { message: TIME_ENTRY_NOT_FOUND });
  const [place] = await tx
    .select({
      workspaceId: projectTable.workspaceId,
      projectId: projectTable.id,
      projectKey: projectTable.slug,
      taskNumber: taskTable.number,
      taskTitle: taskTable.title,
      person: userTable.name,
      machine: workCenterTable.name,
    })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(userTable, eq(userTable.id, timeEntryTable.userId))
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, timeEntryTable.workCenterId),
    )
    .where(eq(timeEntryTable.id, entryId))
    .limit(1);
  if (!place) throw new HTTPException(404, { message: TIME_ENTRY_NOT_FOUND });
  return { entry, place };
}
export type OthersTime = Awaited<ReturnType<typeof lockOthersTime>>;

/** Refuses times for somebody else that can't be right. */
export async function assertOthersTime(
  tx: Transaction,
  { entry, place, next }: OthersTime & { next: Range },
): Promise<void> {
  if (sameTime(entry, next)) return;
  const now = new Date();
  const end = next.endTime ?? now;
  if (next.startTime > now || end > now) {
    throw new HTTPException(400, {
      message: "Time you change for somebody else can't be in the future.",
    });
  }
  // A timer that still runs has no length yet: it gets one when it ends.
  if (next.endTime && tooLong(next.startTime, next.endTime)) {
    throw new HTTPException(400, {
      message: `Time you change for somebody else can be at most ${MAX_ENTERED_HOURS} hours long.`,
    });
  }
  // Making it shorter can't bring a new overlap, and must stay possible
  // where two entries overlap already.
  if (next.startTime >= entry.startTime && end <= (entry.endTime ?? now)) {
    return;
  }
  const machine = entry.workKind === "machine";
  const whose = machine
    ? entry.workCenterId && { workCenterId: entry.workCenterId }
    : entry.userId && { userId: entry.userId };
  if (!whose) return;
  const taken = await hasTimeWithin(tx, {
    workspaceId: place.workspaceId,
    whose,
    start: next.startTime,
    end,
    exceptIds: [entry.id],
  });
  if (taken) {
    throw new HTTPException(409, {
      message: machine
        ? "The machine already has time recorded then. Choose other times, or correct the time that is there."
        : "This person already has time recorded then. Choose other times, or correct the time that is there.",
    });
  }
}

/**
 * Says who changed (`next`) or deleted (null) somebody else's hours, and what
 * they were. A new note alone is no change of hours.
 */
export async function recordOthersTime(
  context: PostingContext,
  {
    entry,
    place,
    next,
    userId,
  }: OthersTime & {
    next: Range | null;
    /** Who did it. */
    userId: string;
  },
): Promise<void> {
  if (next && sameTime(entry, next)) return;
  const iso = (time: Date | null) => time?.toISOString() ?? null;
  const times = {
    from: iso(entry.startTime),
    to: iso(entry.endTime),
    ...(next && { newFrom: iso(next.startTime), newTo: iso(next.endTime) }),
  };
  const person = entry.workKind === "machine" ? place.machine : place.person;

  const [order] = entry.operationId
    ? await context.tx
        .select({
          id: workOrderTable.id,
          operation: workOrderOperationTable.name,
        })
        .from(workOrderOperationTable)
        .innerJoin(
          workOrderTable,
          eq(workOrderTable.id, workOrderOperationTable.workOrderId),
        )
        .where(eq(workOrderOperationTable.id, entry.operationId))
        .limit(1)
    : [];
  if (order) {
    await recordEvent(context.tx, {
      workspaceId: place.workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: order.id,
      action: next ? "time_changed" : "time_deleted",
      actorId: userId,
      changes: { operation: order.operation, person, ...times },
    });
  } else {
    const action: AuditAction = next
      ? "time_entry.changed"
      : "time_entry.deleted";
    context.afterCommit(() =>
      trackAudit(() =>
        recordAudit({
          workspaceId: place.workspaceId,
          action,
          target: {
            type: "task",
            id: entry.taskId,
            label:
              place.taskNumber === null
                ? null
                : `${place.projectKey}-${place.taskNumber}`,
          },
          // The project hides it from people who can't open it.
          metadata: {
            projectId: place.projectId,
            timeEntryId: entry.id,
            personId: entry.userId,
            person,
            ...times,
          },
          actor: { userId },
        }),
      ),
    );
  }

  const to = entry.userId;
  if (!to || entry.workKind === "machine") return;
  context.afterCommit(() =>
    notifySystem({
      userId: to,
      type: next ? TIME_CHANGED_NOTICE : TIME_DELETED_NOTICE,
      // English fallbacks for email and digests; the web renders the type.
      title: next ? "Your time was changed" : "Your time was deleted",
      content: place.taskTitle,
      eventData: {
        workspaceId: place.workspaceId,
        projectId: place.projectId,
        taskTitle: place.taskTitle,
        ...times,
      },
      // The task, so whoever can't see it any more gets nothing.
      resourceId: entry.taskId,
      resourceType: "task",
      actorId: userId,
    }),
  );
}
