import {
  addDecimal,
  compareDecimal,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { defaultBillableForTask } from "../costing/billable";
import { assertProjectTakesTime, guardNewTime } from "../costing/time-cost";
import {
  itemTable,
  type OperationBatchStatus,
  operationBatchMemberTable,
  operationBatchTable,
  projectTable,
  taskTable,
  timeEntryTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { takeNextNumber } from "../production/platform";
import {
  OPERATION_BATCH_EVENTS,
  OPERATION_BATCH_RECORD_TYPE,
  type ProductionRecordEvent,
  WORK_ORDER_EVENTS,
} from "../production/types";
import {
  outsideProblems,
  type Place,
  startProblems,
} from "../production-floor/gates";
import { announce, rememberWarnings } from "../production-floor/notes";
import {
  beginWork,
  finishOperation,
  reportQuantity,
} from "../production-floor/operations";
import { priceStopped } from "../production-floor/timers";
import { notHiddenProject } from "../project/visibility";
import { skillProblemsToAccept } from "../skill/gate";
import { stopRunningEntries } from "../time-entry/timer";
import { assertWeekTakesTime } from "../time-week/guard";
import {
  assertPreflight,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { lockOperation } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";

// One run of the same operation for several orders. Started, reported
// and finished together; the time it took is split back to each order by
// the pieces each made, as ordinary time entries, so cost and the order's
// time follow as for any timer. Pieces are reported per order, so each
// order backflushes its own material.

export const MAX_BATCH_MEMBERS = 50;

const bad = (message: string): never => {
  throw new HTTPException(400, { message });
};
const conflict = (message: string): never => {
  throw new HTTPException(409, { message });
};

/**
 * Splits whole seconds by weight, largest remainders first, so the parts
 * add up to the total. All-zero weights split evenly.
 */
export function splitSeconds(
  total: number,
  weights: readonly number[],
): number[] {
  if (weights.length === 0) return [];
  const safe = weights.map((weight) => (weight > 0 ? weight : 0));
  const sum = safe.reduce((a, b) => a + b, 0);
  const shares =
    sum > 0
      ? safe.map((w) => (total * w) / sum)
      : safe.map(() => total / safe.length);
  const parts = shares.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = shares
    .map((share, index) => ({ index, rest: share - Math.floor(share) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    parts[index] = (parts[index] ?? 0) + 1;
    left--;
  }
  return parts;
}

type BatchRow = typeof operationBatchTable.$inferSelect;

async function lockBatch(
  context: PostingContext,
  workspaceId: string,
  batchId: string,
) {
  const [batch] = await context.tx
    .select()
    .from(operationBatchTable)
    .where(
      and(
        eq(operationBatchTable.id, batchId),
        eq(operationBatchTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  if (!batch) throw new HTTPException(404, { message: "Batch not found" });
  const members = await context.tx
    .select({
      operationId: operationBatchMemberTable.operationId,
      projectId: taskTable.projectId,
    })
    .from(operationBatchMemberTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, operationBatchMemberTable.operationId),
    )
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(eq(operationBatchMemberTable.batchId, batch.id))
    .orderBy(asc(workOrderTable.number));
  return { batch, members };
}

function tell(
  context: PostingContext,
  name: (typeof OPERATION_BATCH_EVENTS)[keyof typeof OPERATION_BATCH_EVENTS],
  batch: Pick<BatchRow, "id" | "workspaceId" | "number">,
  status: OperationBatchStatus,
  userId: string,
  projectIds: readonly string[],
) {
  const event: ProductionRecordEvent = {
    workspaceId: batch.workspaceId,
    recordId: batch.id,
    number: batch.number,
    status,
    userId,
    projectIds: [...new Set(projectIds)],
  };
  context.afterCommit(() => publishEvent(name, event));
}

/** Groups open operations of several orders into one planned batch. */
export async function createBatch(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    operationIds: readonly string[];
    note?: string | null;
  },
): Promise<{ id: string; number: string }> {
  const { tx } = context;
  const ids = [...new Set(input.operationIds)];
  if (ids.length < 2) bad("operationIds: a batch runs at least two operations");
  if (ids.length > MAX_BATCH_MEMBERS)
    bad(`operationIds: at most ${MAX_BATCH_MEMBERS}`);
  const places = [];
  for (const id of [...ids].sort()) {
    places.push(await lockOperation(context, input.workspaceId, id));
  }
  const first = places[0]?.operation;
  for (const { order, operation } of places) {
    if (!["released", "in_progress", "paused"].includes(order.status)) {
      conflict(`${order.number} is not on the floor.`);
    }
    if (["done", "cancelled"].includes(operation.status)) {
      conflict(`${order.number}, "${operation.name}" is finished.`);
    }
    const same = first?.processId
      ? operation.processId === first.processId
      : operation.name.trim().toLowerCase() ===
        first?.name.trim().toLowerCase();
    if (!same)
      bad("A batch runs one operation: the same process on every order.");
  }
  const busy = await tx
    .select({ id: operationBatchMemberTable.operationId })
    .from(operationBatchMemberTable)
    .where(inArray(operationBatchMemberTable.operationId, ids))
    .limit(1);
  if (busy.length > 0)
    conflict("One of these operations is already in a batch.");
  for (const { order, operation } of places) {
    if ((await outsideProblems(tx, operation)).length > 0) {
      conflict(`${order.number}, "${operation.name}" is with a supplier.`);
    }
  }
  const number = await takeNextNumber(tx, {
    workspaceId: input.workspaceId,
    sequenceKey: OPERATION_BATCH_RECORD_TYPE,
  });
  const [batch] = await tx
    .insert(operationBatchTable)
    .values({
      workspaceId: input.workspaceId,
      number,
      workCenterId: first?.workCenterId ?? null,
      note: input.note?.trim() || null,
      createdBy: input.userId,
    })
    .returning();
  if (!batch) throw new HTTPException(500, { message: "Not saved" });
  await tx.insert(operationBatchMemberTable).values(
    ids.map((operationId) => ({
      batchId: batch.id,
      operationId,
      workspaceId: input.workspaceId,
    })),
  );
  tell(
    context,
    OPERATION_BATCH_EVENTS.created,
    batch,
    "planned",
    input.userId,
    places.map(({ order }) => order.projectId),
  );
  return { id: batch.id, number };
}

/** Starts every operation of the batch at once; the caller's other timer stops. */
export async function startBatch(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    batchId: string;
    acknowledgedWarnings?: readonly string[];
  },
): Promise<void> {
  const { tx } = context;
  const { batch, members } = await lockBatch(
    context,
    input.workspaceId,
    input.batchId,
  );
  if (batch.status !== "planned") conflict("Only a planned batch starts.");
  const at = new Date();
  // The same gates as a start on the floor, for every order at once.
  const settings = await loadProductionSettings(tx, input.workspaceId);
  const found: { order: Place["order"]; problems: PostingProblem[] }[] = [];
  for (const { operationId } of members) {
    const place = await lockOperation(context, input.workspaceId, operationId);
    if (["done", "cancelled"].includes(place.operation.status)) continue;
    found.push({
      order: place.order,
      problems: [
        ...(await startProblems(tx, place, settings)),
        ...(await skillProblemsToAccept(tx, {
          ...place,
          userId: input.userId,
          at,
        })),
      ],
    });
  }
  if (found.length === 0)
    conflict("Every operation of this batch is finished.");
  assertPreflight(
    found.flatMap(({ problems }) => problems),
    input.acknowledgedWarnings,
  );
  for (const { order, problems } of found) {
    const { taskId } = order;
    // All of them were accepted, or the line above would have thrown.
    await rememberWarnings(context, order, input.userId, problems);
    await assertProjectTakesTime(tx, taskId, undefined);
    await guardNewTime(tx, taskId, at);
    await assertWeekTakesTime(tx, { taskId, userId: input.userId, at: [at] });
  }
  const stopped = await stopRunningEntries(context.tx, input.userId, at);
  await priceStopped(
    context,
    stopped.map(({ id }) => id),
    input.userId,
  );
  for (const { operationId } of members) {
    const place = await lockOperation(context, input.workspaceId, operationId);
    if (["done", "cancelled"].includes(place.operation.status)) continue;
    const begun = await beginWork(context, place, {
      userId: input.userId,
      at,
      running: true,
    });
    // Each order hears it, as from a timer: an operation with an inspection
    // plan gets its lot, without which it can't be finished.
    announce(context, begun, input.userId, WORK_ORDER_EVENTS.operationStarted);
  }
  await context.tx
    .update(operationBatchTable)
    .set({
      status: "running",
      startedAt: at,
      startedBy: input.userId,
      updatedAt: at,
    })
    .where(eq(operationBatchTable.id, batch.id));
  tell(
    context,
    OPERATION_BATCH_EVENTS.started,
    batch,
    "running",
    input.userId,
    members.map((m) => m.projectId),
  );
}

export type BatchReport = {
  operationId: string;
  good: string;
  scrap?: string;
  reasonId?: string | null;
};

/**
 * Reports each order's pieces, splits the batch's time over them and
 * finishes every operation. One posting: all of it or none.
 */
export async function finishBatch(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    batchId: string;
    reports: readonly BatchReport[];
    /** For an operation that finishes short of its target. */
    shortReason?: string | null;
    acknowledgedWarnings?: readonly string[];
  },
): Promise<void> {
  const { tx } = context;
  const { batch, members } = await lockBatch(
    context,
    input.workspaceId,
    input.batchId,
  );
  if (batch.status !== "running" || !batch.startedAt)
    conflict("Only a running batch finishes.");
  const byOperation = new Map(
    input.reports.map((report) => [report.operationId, report]),
  );
  for (const report of input.reports) {
    if (!members.some((m) => m.operationId === report.operationId)) {
      bad("reports: an operation that is not in this batch");
    }
    for (const value of [report.good, report.scrap ?? "0"]) {
      if (!isDecimalString(value) || value.startsWith("-"))
        bad("reports: numbers of zero or more");
    }
  }
  const at = new Date();
  const startedAt = batch.startedAt ?? at;
  const total = Math.max(
    0,
    Math.floor((at.getTime() - startedAt.getTime()) / 1000),
  );
  // An order someone finished on its own meanwhile takes no time or pieces.
  const open = [];
  for (const { operationId } of members) {
    const place = await lockOperation(context, input.workspaceId, operationId);
    if (["done", "cancelled"].includes(place.operation.status)) continue;
    open.push({ operationId, place });
  }
  const pieces = open.map(({ operationId }) => {
    const report = byOperation.get(operationId);
    return report ? Number(addDecimal(report.good, report.scrap ?? "0")) : 0;
  });
  const seconds = splitSeconds(total, pieces);
  const entryIds: string[] = [];
  // The time is of the person who started the batch, one order after the
  // other, so it never counts the same minute twice.
  const workedBy = batch.startedBy ?? input.userId;
  let from = startedAt.getTime();
  for (const [index, { operationId, place }] of open.entries()) {
    const share = seconds[index] ?? 0;
    if (share > 0) {
      const startTime = new Date(from);
      const endTime = new Date(from + share * 1000);
      from = endTime.getTime();
      await assertProjectTakesTime(tx, place.order.taskId, endTime);
      await guardNewTime(tx, place.order.taskId, startTime);
      await assertWeekTakesTime(tx, {
        taskId: place.order.taskId,
        userId: workedBy,
        at: [startTime],
      });
      const [entry] = await tx
        .insert(timeEntryTable)
        .values({
          taskId: place.order.taskId,
          userId: workedBy,
          description: batch.number,
          startTime,
          endTime,
          duration: share,
          billable: await defaultBillableForTask(tx, place.order.taskId),
          operationId,
          workKind: "labour",
          workCenterId: place.operation.workCenterId,
        })
        .returning({ id: timeEntryTable.id });
      if (entry) {
        entryIds.push(entry.id);
        await tx
          .update(operationBatchMemberTable)
          .set({ timeEntryId: entry.id })
          .where(
            and(
              eq(operationBatchMemberTable.batchId, batch.id),
              eq(operationBatchMemberTable.operationId, operationId),
            ),
          );
      }
    }
  }
  await priceStopped(context, entryIds, input.userId);
  const call = { workspaceId: input.workspaceId, userId: input.userId, at };
  for (const { operationId } of open) {
    const report = byOperation.get(operationId);
    if (report && compareDecimal(report.good, "0") > 0) {
      await reportQuantity(context, {
        ...call,
        operationId,
        kind: "good",
        quantity: roundDecimal(report.good),
        keepOpen: true,
        acknowledgedWarnings: input.acknowledgedWarnings,
      });
    }
    if (report?.scrap && compareDecimal(report.scrap, "0") > 0) {
      await reportQuantity(context, {
        ...call,
        operationId,
        kind: "scrap",
        quantity: roundDecimal(report.scrap),
        reasonId: report.reasonId ?? null,
        note: report.reasonId ? null : batch.number,
        keepOpen: true,
        acknowledgedWarnings: input.acknowledgedWarnings,
      });
    }
    await finishOperation(context, {
      ...call,
      operationId,
      acknowledgedWarnings: input.acknowledgedWarnings,
      shortReason: input.shortReason ?? null,
    });
  }
  await tx
    .update(operationBatchTable)
    .set({
      status: "done",
      finishedAt: at,
      finishedBy: input.userId,
      updatedAt: at,
    })
    .where(eq(operationBatchTable.id, batch.id));
  tell(
    context,
    OPERATION_BATCH_EVENTS.finished,
    batch,
    "done",
    input.userId,
    members.map((m) => m.projectId),
  );
}

/** Drops a batch that has not finished; its operations stay as they are. */
export async function cancelBatch(
  context: PostingContext,
  input: { workspaceId: string; userId: string; batchId: string },
): Promise<void> {
  const { batch, members } = await lockBatch(
    context,
    input.workspaceId,
    input.batchId,
  );
  if (!["planned", "running"].includes(batch.status))
    conflict("This batch is finished.");
  await context.tx
    .delete(operationBatchMemberTable)
    .where(eq(operationBatchMemberTable.batchId, batch.id));
  await context.tx
    .update(operationBatchTable)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(eq(operationBatchTable.id, batch.id));
  tell(
    context,
    OPERATION_BATCH_EVENTS.cancelled,
    batch,
    "cancelled",
    input.userId,
    members.map((m) => m.projectId),
  );
}

/**
 * Batches the reader may see: one whose orders are all in hidden projects
 * is left out, and hidden orders are left out of the members.
 */
export async function listBatches(
  executor: Executor,
  reader: { workspaceId: string; hiddenProjectIds: readonly string[] },
  filter: { status?: OperationBatchStatus; batchId?: string } = {},
) {
  const batches = await executor
    .select({
      id: operationBatchTable.id,
      number: operationBatchTable.number,
      status: operationBatchTable.status,
      note: operationBatchTable.note,
      workCenterId: operationBatchTable.workCenterId,
      workCenterName: workCenterTable.name,
      startedAt: operationBatchTable.startedAt,
      finishedAt: operationBatchTable.finishedAt,
      createdAt: operationBatchTable.createdAt,
    })
    .from(operationBatchTable)
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, operationBatchTable.workCenterId),
    )
    .where(
      and(
        eq(operationBatchTable.workspaceId, reader.workspaceId),
        filter.status
          ? eq(operationBatchTable.status, filter.status)
          : undefined,
        filter.batchId ? eq(operationBatchTable.id, filter.batchId) : undefined,
      ),
    )
    .orderBy(
      sql`case ${operationBatchTable.status} when 'running' then 0 when 'planned' then 1 else 2 end`,
      desc(operationBatchTable.createdAt),
    )
    .limit(200);
  if (batches.length === 0) return [];
  const members = await executor
    .select({
      batchId: operationBatchMemberTable.batchId,
      operationId: workOrderOperationTable.id,
      operationName: workOrderOperationTable.name,
      status: workOrderOperationTable.status,
      targetQuantity: workOrderOperationTable.targetQuantity,
      goodQuantity: workOrderOperationTable.goodQuantity,
      workOrderId: workOrderTable.id,
      workOrderNumber: workOrderTable.number,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
    })
    .from(operationBatchMemberTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, operationBatchMemberTable.operationId),
    )
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        inArray(
          operationBatchMemberTable.batchId,
          batches.map((b) => b.id),
        ),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
      ),
    )
    .orderBy(asc(workOrderTable.number));
  return batches.flatMap((batch) => {
    const mine = members
      .filter((member) => member.batchId === batch.id)
      .map(({ batchId: _, ...member }) => ({
        ...member,
        targetQuantity: roundDecimal(member.targetQuantity),
        goodQuantity: roundDecimal(member.goodQuantity),
      }));
    // A cancelled batch keeps no members, and a batch of hidden orders shows nothing.
    if (mine.length === 0) return [];
    return [
      {
        ...batch,
        startedAt: batch.startedAt?.toISOString() ?? null,
        finishedAt: batch.finishedAt?.toISOString() ?? null,
        createdAt: batch.createdAt.toISOString(),
        members: mine,
      },
    ];
  });
}
