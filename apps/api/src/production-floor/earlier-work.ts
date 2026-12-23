import {
  and,
  eq,
  gt,
  isNull,
  lt,
  max,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { defaultBillableForTask } from "../costing/billable";
import { publishLedgerChange } from "../costing/ledger";
import {
  assertProjectTakesTime,
  guardNewTime,
  syncTimeEntryCost,
} from "../costing/time-cost";
import {
  inventoryCountLineTable,
  inventoryCountTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemTable,
  projectTable,
  type TimeEntryWorkKind,
  taskTable,
  timeEntryTable,
  userTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderTable,
  workspaceTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { WORK_ORDER_EVENTS } from "../production/types";
import { usersWhoCanSeeProject } from "../project/visibility";
import { skillProblemsToAccept } from "../skill/gate";
import { resolveDuration } from "../time-entry/duration";
import { assertWeekTakesTime } from "../time-week/guard";
import { memberIdsWith } from "../utils/member-ids-with";
import {
  assertPreflight,
  type PostingContext,
  type PostingProblem,
  type Transaction,
} from "../utils/posting";
import { localDateString } from "../utils/timezone";
import { resolveTimezone } from "../utils/zoned-date";
import { lockOperation } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import {
  outsideProblems,
  type Place,
  stateProblems,
  waitingProblems,
} from "./gates";
import { announce, remember, rememberWarnings } from "./notes";
import {
  beginWork,
  finishIfReached,
  finishOperation,
  withWarnings,
} from "./operations";
import { reportUnits } from "./report-units";
import { settleOperationTime } from "./timers";

// Work somebody did days ago and nobody recorded: a plant that starts in the
// middle of a month, a forgotten shift. One finished time entry and the
// pieces made in it, under the rules of live work, dated when it was done.
// It never starts, stops or moves a timer.

const DAY_MS = 24 * 60 * 60 * 1000;
export const EARLIER_WORK_DAYS = 92;
const MAX_HOURS = 24;

export type EarlierWork = {
  workspaceId: string;
  operationId: string;
  /** Who enters it. */
  userId: string;
  /** Who did it; null for the work center's machine. */
  workerId: string | null;
  kind: TimeEntryWorkKind;
  start: Date;
  end: Date;
  good?: string;
  goodLotIds?: readonly string[];
  scrap?: string;
  scrapReasonId?: string | null;
  scrapLotIds?: readonly string[];
  note?: string | null;
  /** The operation is done with it. */
  finish?: boolean;
  shortReason?: string | null;
  acknowledgedWarnings?: readonly string[];
};

const bad = (message: string) => new HTTPException(400, { message });

function assertRange({ start, end }: EarlierWork): void {
  const now = Date.now();
  if (end.getTime() <= start.getTime()) {
    throw bad("end: must be after the start");
  }
  if (end.getTime() > now) {
    throw bad(
      "end: this is for work that is over. Use the floor for work now.",
    );
  }
  if (end.getTime() - start.getTime() > MAX_HOURS * 60 * 60 * 1000) {
    throw bad(
      `end: at most ${MAX_HOURS} hours after the start. Enter each shift by itself.`,
    );
  }
  if (now - start.getTime() > EARLIER_WORK_DAYS * DAY_MS) {
    throw bad(`start: at most ${EARLIER_WORK_DAYS} days ago`);
  }
}

/** Whoever did it may see the order, as when the operation is given to them. */
async function workerProblems(
  { order, operation }: Place,
  workerId: string,
): Promise<PostingProblem[]> {
  const readers = await memberIdsWith(order.workspaceId, {
    work_order: ["read"],
  });
  const allowed = readers.includes(workerId)
    ? await usersWhoCanSeeProject(order.projectId, [workerId])
    : new Set<string>();
  if (allowed.has(workerId)) return [];
  return [
    {
      code: "assignee_no_access",
      severity: "block",
      message:
        "This person can't see the order. Choose somebody else, or give them access to its project first.",
      target: { type: "work_order_operation", id: operation.id },
    },
  ];
}

/** Nobody works twice at the same time, and neither does a machine. */
async function overlapProblems(
  tx: Transaction,
  { operation }: Place,
  input: EarlierWork,
): Promise<PostingProblem[]> {
  const { workerId, workspaceId, start, end } = input;
  // Two entries for one person at once wait for each other here.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`earlier_work:${workerId ?? operation.workCenterId}`}))`,
  );
  const whose: SQL | undefined = workerId
    ? and(
        eq(timeEntryTable.userId, workerId),
        or(
          isNull(timeEntryTable.workKind),
          ne(timeEntryTable.workKind, "machine"),
        ),
      )
    : and(
        eq(timeEntryTable.workCenterId, operation.workCenterId ?? ""),
        eq(timeEntryTable.workKind, "machine"),
      );
  const [other] = await tx
    .select({ id: timeEntryTable.id })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        whose,
        isNull(timeEntryTable.correctsId),
        lt(timeEntryTable.startTime, end),
        or(isNull(timeEntryTable.endTime), gt(timeEntryTable.endTime, start)),
      ),
    )
    .limit(1);
  if (!other) return [];
  // It may be in a project the caller can't see, so it is not named.
  return [
    {
      code: workerId ? "earlier_time_overlaps" : "earlier_machine_overlaps",
      severity: "block",
      message: workerId
        ? "This person already has time recorded then. Choose other times, or correct the time that is there."
        : "The machine already has time recorded then. Choose other times, or correct the time that is there.",
      target: { type: "work_order_operation", id: operation.id },
    },
  ];
}

async function hasRunningTimer(tx: Transaction, operationId: string) {
  const [running] = await tx
    .select({ id: timeEntryTable.id })
    .from(timeEntryTable)
    .where(
      and(
        eq(timeEntryTable.operationId, operationId),
        isNull(timeEntryTable.endTime),
      ),
    )
    .limit(1);
  return Boolean(running);
}

/** Work or pieces of the operation that are newer than `end`, if any. */
async function lastWorkAt(
  tx: Transaction,
  operationId: string,
  end: Date,
): Promise<Date> {
  const [pieces] = await tx
    .select({ at: max(workOrderQuantityTable.recordedAt) })
    .from(workOrderQuantityTable)
    .where(eq(workOrderQuantityTable.operationId, operationId));
  const [time] = await tx
    .select({ at: max(timeEntryTable.endTime) })
    .from(timeEntryTable)
    .where(eq(timeEntryTable.operationId, operationId));
  return new Date(
    Math.max(
      end.getTime(),
      pieces?.at?.getTime() ?? 0,
      time?.at?.getTime() ?? 0,
    ),
  );
}

/** The day the work belongs to: where it began, as time and attendance do. */
async function workDay(tx: Transaction, workspaceId: string, start: Date) {
  const [workspace] = await tx
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  return localDateString(start, resolveTimezone(workspace?.timezone));
}

/**
 * Stock this posting moved on the day of the work, though somebody counted
 * it after the work: the count found the shelf as the work had left it, so
 * the move would be booked twice.
 */
async function countedSince(
  tx: Transaction,
  { order, operation }: Place,
  { postingDay, end }: { postingDay: string; end: Date },
): Promise<PostingProblem[]> {
  const items = await tx
    .selectDistinct({ number: itemTable.number })
    .from(inventoryLedgerTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .innerJoin(
      inventoryCountLineTable,
      and(
        eq(inventoryCountLineTable.itemId, inventoryLedgerTable.itemId),
        sql`${inventoryCountLineTable.binKey} = coalesce(${inventoryLedgerTable.binId}, '')`,
        sql`${inventoryCountLineTable.lotKey} = coalesce(${inventoryLedgerTable.lotId}, '')`,
      ),
    )
    .innerJoin(
      inventoryCountTable,
      and(
        eq(inventoryCountTable.id, inventoryCountLineTable.countId),
        eq(inventoryCountTable.siteId, inventoryLedgerTable.siteId),
      ),
    )
    .innerJoin(itemTable, eq(itemTable.id, inventoryLedgerTable.itemId))
    .where(
      and(
        eq(inventoryDocumentTable.sourceType, "work_order"),
        eq(inventoryDocumentTable.sourceId, order.id),
        // Written by this transaction.
        sql`${inventoryLedgerTable.createdAt} = now()`,
        eq(inventoryLedgerTable.postingDate, postingDay),
        gt(inventoryCountLineTable.countedAt, end),
        ne(inventoryCountTable.status, "cancelled"),
      ),
    )
    .orderBy(itemTable.number);
  if (items.length === 0) return [];
  const names = items.map(({ number }) => number).join(", ");
  return [
    {
      code: "earlier_work_counted",
      severity: "block",
      message: `Stock of ${names} was counted after this work, so it can't move on that day any more. Save only the time here, report the pieces on the shop floor, and count that stock again.`,
      values: { items: names },
      target: { type: "work_order_operation", id: operation.id },
    },
  ];
}

export async function enterEarlierWork(
  context: PostingContext,
  input: EarlierWork,
): Promise<{ timeEntryId: string; reportIds: string[] }> {
  const { tx } = context;
  const { start, end, userId, workerId } = input;
  assertRange(input);
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { order, operation } = place;
  const target = { type: "work_order_operation", id: operation.id };
  const settings = await loadProductionSettings(tx, input.workspaceId);
  const busy = await hasRunningTimer(tx, operation.id);

  const problems = stateProblems(place);
  if (problems.length === 0) {
    problems.push(
      ...(await waitingProblems(tx, place, settings)),
      ...(await outsideProblems(tx, operation)),
    );
  }
  if (workerId) {
    problems.push(
      ...(await workerProblems(place, workerId)),
      ...(await skillProblemsToAccept(tx, {
        ...place,
        userId: workerId,
        at: start,
      })),
    );
  } else if (!operation.workCenterId) {
    problems.push({
      code: "work_center_missing",
      severity: "block",
      message: `"${operation.name}" has no work center, so it has no machine to run.`,
      values: { operation: operation.name },
      target,
    });
  }
  if (input.finish && busy) {
    problems.push({
      code: "earlier_timer_running",
      severity: "block",
      message: `Somebody is working on "${operation.name}" now. Enter the work without finishing it, or let them finish it on the floor.`,
      values: { operation: operation.name },
      target,
    });
  }
  problems.push(...(await overlapProblems(tx, place, input)));
  const { acknowledged } = assertPreflight(
    problems,
    input.acknowledgedWarnings,
  );
  await assertProjectTakesTime(tx, order.taskId, end);
  await guardNewTime(tx, order.taskId, start);
  await assertWeekTakesTime(tx, {
    taskId: order.taskId,
    userId: workerId,
    at: [start],
  });

  const note = input.note?.trim() || null;
  const [entry] = await tx
    .insert(timeEntryTable)
    .values({
      taskId: order.taskId,
      userId: workerId,
      description: note ?? "",
      startTime: start,
      endTime: end,
      duration: resolveDuration(start, end),
      billable:
        workerId !== null && (await defaultBillableForTask(tx, order.taskId)),
      operationId: operation.id,
      workKind: input.kind,
      workCenterId: operation.workCenterId,
    })
    .returning({ id: timeEntryTable.id });
  if (!entry) {
    throw new HTTPException(500, { message: "Failed to save the work" });
  }
  const change = await syncTimeEntryCost(tx, entry.id, userId);
  context.afterCommit(() => publishLedgerChange(change, userId));

  await beginWork(context, place, { userId, at: start, running: false });
  // It may be older than what was recorded first.
  await tx
    .update(workOrderOperationTable)
    .set({
      startedAt: sql`least(${workOrderOperationTable.startedAt}, ${sql.param(start, workOrderOperationTable.startedAt)})`,
    })
    .where(eq(workOrderOperationTable.id, operation.id));
  await tx
    .update(workOrderTable)
    .set({
      startedAt: sql`least(${workOrderTable.startedAt}, ${sql.param(start, workOrderTable.startedAt)})`,
    })
    .where(eq(workOrderTable.id, order.id));

  const call = {
    workspaceId: input.workspaceId,
    operationId: operation.id,
    userId,
    acknowledgedWarnings: input.acknowledgedWarnings,
    at: end,
  };
  const postingDay = await workDay(tx, input.workspaceId, start);
  const reportIds = await withWarnings(acknowledged, async () => {
    const ids: string[] = [];
    if (input.good) {
      ids.push(
        ...(await reportUnits(
          context,
          {
            ...call,
            kind: "good",
            quantity: input.good,
            note,
            forOthers: true,
            keepOpen: true,
          },
          input.goodLotIds ?? [],
        )),
      );
    }
    if (input.scrap) {
      ids.push(
        ...(await reportUnits(
          context,
          {
            ...call,
            kind: "scrap",
            quantity: input.scrap,
            reasonId: input.scrapReasonId,
            note,
            forOthers: true,
            keepOpen: true,
            postingDay,
          },
          input.scrapLotIds ?? [],
        )),
      );
    }
    return ids;
  });
  // Its cost on the order; the operation waits again when nobody is at it.
  await settleOperationTime(context, { entryIds: [entry.id], userId });
  const [person] = workerId
    ? await tx
        .select({ name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, workerId))
        .limit(1)
    : [];
  await remember(context, order, userId, "earlier_work_entered", {
    operation: operation.name,
    person: person?.name ?? null,
    kind: input.kind,
    start: start.toISOString(),
    end: end.toISOString(),
    ...(input.good && { good: input.good }),
    ...(input.scrap && { scrap: input.scrap }),
    timeEntryId: entry.id,
  });
  await rememberWarnings(context, order, userId, acknowledged);

  const finishing = {
    ...call,
    at: await lastWorkAt(tx, operation.id, end),
    postingDay,
  };
  if (input.finish) {
    await withWarnings(acknowledged, () =>
      finishOperation(context, {
        ...finishing,
        shortReason: input.shortReason,
      }),
    );
  } else if (settings.autoFinish && !busy && reportIds.length > 0) {
    await finishIfReached(context, order, finishing);
  }
  assertPreflight(await countedSince(tx, place, { postingDay, end }));

  // As a timer would: it opens the inspection of an operation that has one.
  announce(context, place, userId, WORK_ORDER_EVENTS.operationStarted);
  if (workerId) {
    context.afterCommit(() =>
      publishEvent("time-entry.created", {
        timeEntryId: entry.id,
        taskId: order.taskId,
        userId,
        // Somebody else's time: they are told like a watcher of the task.
        ...(workerId !== userId && { forUserId: workerId }),
      }),
    );
  }
  return { timeEntryId: entry.id, reportIds };
}
