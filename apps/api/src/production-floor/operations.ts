import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { clockOutAtShiftEnd } from "../attendance/clock";
import { defaultBillableForTask } from "../costing/billable";
import { assertProjectTakesTime, guardNewTime } from "../costing/time-cost";
import {
  type TimeEntryWorkKind,
  taskTable,
  timeEntryTable,
  type WorkOrderOperationStatus,
  type WorkOrderQuantityKind,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { WORK_ORDER_EVENTS } from "../production/types";
import { notHiddenProject } from "../project/visibility";
import { skillProblemsToAccept } from "../skill/gate";
import { stopRunningEntries } from "../time-entry/timer";
import { assertWeekTakesTime } from "../time-week/guard";
import {
  assertPreflight,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { instructionFinishProblems } from "../work-instruction/service";
import {
  changeWorkOrderStatus,
  loadWorkOrder,
  lockOperation,
  refreshOperationReadiness,
  type WorkOrderRow,
} from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import { backflushScrapped } from "../work-order-material/output";
import { receiveOutput } from "../work-order-material/service";
import { ensureUnits } from "../work-order-material/units";
import { checkProblems } from "./checks";
import {
  type Place,
  startProblems,
  stateProblems,
  waitingProblems,
} from "./gates";
import { announce, remember, rememberWarnings } from "./notes";
import {
  lastOperations,
  overCompletionProblem,
  pieceCountProblems,
  plain,
  shortBy,
  subtract,
  targetReached,
} from "./progress";
import {
  addToCounter,
  assertPieces,
  loadOrderOperations,
  loadReason,
  refreshOrderProgress,
  refreshUnit,
  unitOfReport,
} from "./reports";
import { endStops, recordStops, type StopReason } from "./stops";
import {
  closeEntries,
  lockOrdersOfTime,
  machineTimers,
  ownProductionTimers,
  priceStopped,
  stopOperationTimers,
  stopOrderTimers,
} from "./timers";

export { refreshOrderProgress } from "./reports";

// What people do at an operation. One body of rules for the web, the floor,
// API keys, MCP and offline replays. The only writer of an operation's
// status and counters, of work_order_quantity and of the order's completed
// and scrapped quantities.
//
// Every write locks the order first, so what two people report at the same
// time adds up. Stopping a timer is never refused.

type Caller = {
  workspaceId: string;
  userId: string;
  operationId: string;
  acknowledgedWarnings?: readonly string[];
  /** When it was done, for an action that waited on an offline device. */
  at?: Date;
  /**
   * The day stock moves are posted on, for work entered later
   * (earlier-work.ts). Left out: today.
   */
  postingDay?: string;
};

const NEWER_TIMER =
  "A newer timer is running, so this earlier start was not recorded. Add the time by hand if it is missing.";

const aboutOperation = (id: string) => ({ type: "work_order_operation", id });

/** The first work at an operation starts it, and with it a released order. */
export async function beginWork(
  context: PostingContext,
  place: Place,
  input: { userId: string | null; at: Date; running: boolean },
): Promise<Place> {
  const { order, operation } = place;
  // The first work on the order makes its serial numbers when the
  // settings say so.
  if (!order.startedAt) {
    await ensureUnits(context, order, input.userId, { starting: true });
  }
  const [begun] = await context.tx
    .update(workOrderOperationTable)
    .set({
      // Pieces reported between two timers leave a paused operation paused.
      status:
        operation.status === "paused" && !input.running
          ? "paused"
          : "in_progress",
      startedAt: operation.startedAt ?? input.at,
    })
    .where(eq(workOrderOperationTable.id, operation.id))
    .returning();
  if (input.running) await endStops(context.tx, [operation.id], input.at);
  return {
    order:
      order.status === "released"
        ? await changeWorkOrderStatus(context, {
            order,
            to: "in_progress",
            userId: input.userId,
            startedAt: input.at,
          })
        : order,
    operation: begun ?? operation,
  };
}

/** Starts setup or labour for the caller, or the work center's machine. */
export async function startOperation(
  context: PostingContext,
  input: Caller & {
    kind: TimeEntryWorkKind;
    /** A project-limited API key's projects: it stops timers only there. */
    stopWithinProjects?: readonly string[] | null;
    /**
     * The projects the caller can't see: an order there is never named.
     * Without the list, none is.
     */
    hiddenProjectIds?: readonly string[];
  },
): Promise<{ timeEntryId: string }> {
  const { tx } = context;
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { order, operation } = place;
  const isMachine = input.kind === "machine";
  const at = input.at ?? new Date();

  // Pressing start twice starts one timer.
  const [running] = await tx
    .select({ id: timeEntryTable.id })
    .from(timeEntryTable)
    .where(
      and(
        eq(timeEntryTable.operationId, operation.id),
        eq(timeEntryTable.workKind, input.kind),
        isNull(timeEntryTable.endTime),
        isMachine ? undefined : eq(timeEntryTable.userId, input.userId),
      ),
    )
    .limit(1);
  if (running) return { timeEntryId: running.id };

  const settings = await loadProductionSettings(tx, input.workspaceId);
  const problems = [
    ...(await startProblems(tx, place, settings)),
    ...(await skillProblemsToAccept(tx, {
      ...place,
      userId: input.userId,
      at,
    })),
  ];
  let machineRuns: Awaited<ReturnType<typeof machineTimers>> = [];
  if (isMachine && !operation.workCenterId) {
    problems.push({
      code: "work_center_missing",
      severity: "block",
      message: `"${operation.name}" has no work center, so it has no machine to run.`,
      values: { operation: operation.name },
      target: aboutOperation(operation.id),
    });
  } else if (isMachine && operation.workCenterId) {
    // Two starts at one machine wait for each other here.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`machine_timer:${operation.workCenterId}`}))`,
    );
    machineRuns = await machineTimers(tx, operation.workCenterId);
    const other = machineRuns.find((run) => run.operationId !== operation.id);
    if (other) {
      problems.push(
        await machineBusyProblem(tx, other.operationId, input.hiddenProjectIds),
      );
    }
  }
  const { acknowledged } = assertPreflight(
    problems,
    input.acknowledgedWarnings,
  );
  await assertProjectTakesTime(tx, order.taskId, undefined);
  await guardNewTime(tx, order.taskId, at);
  await assertWeekTakesTime(tx, {
    taskId: order.taskId,
    userId: isMachine ? null : input.userId,
    at: [at],
  });

  if (isMachine) {
    await closeEntries(context, machineRuns, { at, userId: input.userId });
  } else {
    if (input.at) await refuseOlderStart(tx, input.userId, input.at);
    const stopped = await stopRunningEntries(
      tx,
      input.userId,
      at,
      input.stopWithinProjects,
    );
    await priceStopped(
      context,
      stopped.map(({ id }) => id),
      input.userId,
    );
  }
  const [entry] = await tx
    .insert(timeEntryTable)
    .values({
      taskId: order.taskId,
      // Machine time belongs to the work center, not to who pressed start.
      userId: isMachine ? null : input.userId,
      description: "",
      startTime: at,
      duration: null,
      billable: !isMachine && (await defaultBillableForTask(tx, order.taskId)),
      operationId: operation.id,
      workKind: input.kind,
      workCenterId: operation.workCenterId,
    })
    .returning({ id: timeEntryTable.id });
  if (!entry) {
    throw new HTTPException(500, { message: "Failed to start the timer" });
  }
  const begun = await beginWork(context, place, {
    userId: input.userId,
    at,
    running: true,
  });
  // The order's history has other readers than the caller: what else the
  // machine ran stays out of it.
  await rememberWarnings(
    context,
    order,
    input.userId,
    acknowledged.map((problem) =>
      problem.code === MACHINE_BUSY.code ? MACHINE_BUSY : problem,
    ),
  );
  announce(context, begun, input.userId, WORK_ORDER_EVENTS.operationStarted);
  return { timeEntryId: entry.id };
}

/** The machine runs for an order the reader may not know of. */
const MACHINE_BUSY: PostingProblem = {
  code: "machine_busy",
  severity: "warn",
  message:
    "The machine is running for something else. Starting here stops that.",
  values: { number: null, operation: null },
  target: null,
};

async function machineBusyProblem(
  executor: Executor,
  operationId: string | null,
  hiddenProjectIds: readonly string[] | undefined,
): Promise<PostingProblem> {
  if (!operationId || !hiddenProjectIds) return MACHINE_BUSY;
  const [busy] = await executor
    .select({
      number: workOrderTable.number,
      operation: workOrderOperationTable.name,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(workOrderOperationTable.id, operationId),
        notHiddenProject(taskTable.projectId, hiddenProjectIds),
      ),
    )
    .limit(1);
  if (!busy) return MACHINE_BUSY;
  return {
    ...MACHINE_BUSY,
    message: `The machine is running for ${busy.number}, "${busy.operation}". Starting here stops that.`,
    values: busy,
    target: aboutOperation(operationId),
  };
}

/** A start that waited offline never ends a timer that began after it. */
async function refuseOlderStart(
  executor: Executor,
  userId: string,
  at: Date,
): Promise<void> {
  const [newer] = await executor
    .select({ id: timeEntryTable.id })
    .from(timeEntryTable)
    .where(
      and(
        eq(timeEntryTable.userId, userId),
        isNull(timeEntryTable.endTime),
        gt(timeEntryTable.startTime, at),
      ),
    )
    .limit(1);
  if (newer) throw new HTTPException(409, { message: NEWER_TIMER });
}

/**
 * Stops the caller's timer there, or the machine's while it runs for it.
 * Never refused: why comes after it, through explainStop.
 */
export async function pauseOperation(
  context: PostingContext,
  input: Caller & { kind?: "machine" },
): Promise<void> {
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { workCenterId } = place.operation;
  let running: { id: string; startTime: Date }[] = [];
  if (input.kind !== "machine") {
    running = await ownProductionTimers(context.tx, input);
  } else if (workCenterId) {
    // Another order may have the machine now; its time is not ours to end.
    running = (await machineTimers(context.tx, workCenterId)).filter(
      (run) => run.operationId === input.operationId,
    );
  }
  if (running.length === 0) return;
  await closeEntries(context, running, {
    at: input.at ?? new Date(),
    userId: input.userId,
    stop: {},
  });
  announce(context, place, input.userId, WORK_ORDER_EVENTS.operationPaused);
}

/** Logs good, scrapped or reworked pieces; finishes when the settings say. */
export async function reportQuantity(
  context: PostingContext,
  input: Caller & {
    kind: WorkOrderQuantityKind;
    quantity: string;
    reasonId?: string | null;
    lotId?: string | null;
    note?: string | null;
    /** The caller finishes the operation itself right after. */
    keepOpen?: boolean;
    /**
     * Written down on the order's page for the people who did the work: the
     * caller's own skills say nothing about it.
     */
    forOthers?: boolean;
  },
): Promise<{ id: string }> {
  const { tx } = context;
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { order, operation } = place;
  await assertPieces(tx, order.itemId, input.quantity);
  const note = input.note?.trim() || null;
  const reason = await loadReason(
    tx,
    input.workspaceId,
    input.kind,
    input.reasonId,
  );
  const settings = await loadProductionSettings(tx, input.workspaceId);

  const problems = stateProblems(place);
  const open = problems.length === 0;
  if (open) {
    problems.push(
      ...(await waitingProblems(tx, place, settings)),
      ...(input.forOthers
        ? []
        : await skillProblemsToAccept(tx, {
            ...place,
            userId: input.userId,
            at: input.at,
          })),
    );
  }
  if (input.kind === "scrap" && !reason && !note) {
    problems.push({
      code: "reason_required",
      severity: "block",
      message: "Say why the pieces are scrapped.",
      target: aboutOperation(operation.id),
    });
  }
  const { unit, problems: ofUnit } = await unitOfReport(
    tx,
    order,
    operation,
    input,
  );
  problems.push(...ofUnit);
  // Finished is reason enough: "too many" only adds noise there.
  if (open && input.kind === "good") {
    const over = overCompletionProblem(
      {
        good: addDecimal(operation.goodQuantity, input.quantity),
        target: operation.targetQuantity,
        operationId: operation.id,
      },
      settings,
    );
    if (over) problems.push(over);
  }
  if (open) {
    const { operations, links } = await loadOrderOperations(tx, order.id);
    problems.push(
      ...pieceCountProblems(
        { kind: input.kind, quantity: input.quantity, operation },
        operations,
        links,
      ),
    );
  }
  const { acknowledged } = assertPreflight(
    problems,
    input.acknowledgedWarnings,
  );

  const at = input.at ?? new Date();
  const [row] = await tx
    .insert(workOrderQuantityTable)
    .values({
      workspaceId: input.workspaceId,
      workOrderId: order.id,
      operationId: operation.id,
      kind: input.kind,
      quantity: input.quantity,
      reasonId: reason ? input.reasonId : null,
      lotId: unit?.lotId ?? null,
      note,
      recordedBy: input.userId,
      recordedAt: at,
    })
    .returning({ id: workOrderQuantityTable.id });
  if (!row) throw new HTTPException(500, { message: "Failed to report" });

  const begun = await beginWork(
    context,
    {
      order,
      operation: await addToCounter(
        context,
        operation.id,
        input.kind,
        input.quantity,
      ),
    },
    { userId: input.userId, at, running: false },
  );
  if (unit) await refreshUnit(context, order, unit.lotId);
  const updated = await refreshOrderProgress(context, begun.order);
  if (input.kind === "scrap") {
    await backflushScrapped(context, {
      order: updated,
      userId: input.userId,
      postingDate:
        input.postingDay ?? (await workspaceToday(order.workspaceId, tx)),
    });
  }
  await rememberWarnings(context, order, input.userId, acknowledged);
  announce(
    context,
    { order: updated, operation: begun.operation },
    input.userId,
    WORK_ORDER_EVENTS.operationReported,
    { report: { kind: input.kind, quantity: input.quantity, reason } },
  );
  if (settings.autoFinish && !input.keepOpen) {
    await finishIfReached(context, updated, input);
  }
  return { id: row.id };
}

/**
 * Finishes an operation whose target is reached. When something still keeps
 * it open (a step, the stock), the report stays and people finish by hand.
 */
export async function finishIfReached(
  context: PostingContext,
  order: WorkOrderRow,
  input: Caller,
): Promise<void> {
  const { operations } = await loadOrderOperations(context.tx, order.id);
  const operation = operations.find(({ id }) => id === input.operationId);
  if (!operation || !targetReached(operations, operation, order.quantity)) {
    return;
  }
  const steps: (() => unknown)[] = [];
  try {
    await context.tx.transaction((tx) =>
      finishOperation(
        { tx, afterCommit: (step) => void steps.push(step) },
        {
          workspaceId: input.workspaceId,
          userId: input.userId,
          operationId: operation.id,
          at: input.at,
          postingDay: input.postingDay,
        },
      ),
    );
  } catch (error) {
    if (error instanceof HTTPException && error.status < 500) return;
    throw error;
  }
  for (const step of steps) context.afterCommit(step);
}

/** Takes a report back with an opposite row; the first row stays. */
export async function reverseQuantity(
  context: PostingContext,
  input: Caller & {
    quantityId: string;
    note?: string | null;
    /** Whether the caller may take back what someone else reported. */
    mayCorrectOthers: boolean;
  },
): Promise<{ id: string }> {
  const { tx } = context;
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { order, operation } = place;
  const [row] = await tx
    .select()
    .from(workOrderQuantityTable)
    .where(
      and(
        eq(workOrderQuantityTable.id, input.quantityId),
        eq(workOrderQuantityTable.operationId, operation.id),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Report not found" });
  if (row.recordedBy !== input.userId && !input.mayCorrectOthers) {
    throw new HTTPException(403, {
      message: "Only the person who reported this can take it back",
    });
  }
  const [taken] = await tx
    .select({ id: workOrderQuantityTable.id })
    .from(workOrderQuantityTable)
    .where(eq(workOrderQuantityTable.reversesId, row.id))
    .limit(1);
  if (row.reversesId || taken) {
    throw new HTTPException(409, { message: "This was already taken back" });
  }
  assertPreflight(stateProblems(place));

  const opposite = subtract("0", row.quantity);
  const [created] = await tx
    .insert(workOrderQuantityTable)
    .values({
      workspaceId: row.workspaceId,
      workOrderId: row.workOrderId,
      operationId: row.operationId,
      kind: row.kind,
      quantity: opposite,
      reasonId: row.reasonId,
      lotId: row.lotId,
      note: input.note?.trim() || null,
      reversesId: row.id,
      recordedBy: input.userId,
      // By the same clock as the report, and always after it: the database's
      // own time is when the posting began.
      recordedAt: new Date(Math.max(Date.now(), row.recordedAt.getTime() + 1)),
    })
    .returning({ id: workOrderQuantityTable.id });
  if (!created) throw new HTTPException(500, { message: "Failed to correct" });
  const counted = await addToCounter(context, operation.id, row.kind, opposite);
  if (row.lotId) await refreshUnit(context, order, row.lotId);
  const updated = await refreshOrderProgress(context, order);
  if (compareDecimal(updated.completedQuantity, updated.receivedQuantity) < 0) {
    assertPreflight([
      {
        code: "already_received",
        severity: "block",
        message: `${plain(updated.receivedQuantity)} finished pieces are already received. Void their receipt first.`,
        values: { received: updated.receivedQuantity },
        target: aboutOperation(operation.id),
      },
    ]);
  }
  announce(
    context,
    { order: updated, operation: counted },
    input.userId,
    WORK_ORDER_EVENTS.operationReported,
    { report: { kind: row.kind, quantity: opposite, reason: null } },
  );
  return { id: created.id };
}

/** Why the operation can't be finished yet, and how many pieces it lacks. */
export async function finishProblems(
  executor: Executor,
  place: Place,
  input: { shortReason?: string | null; overrideReason?: string | null },
): Promise<{ problems: PostingProblem[]; short: string }> {
  const { order, operation } = place;
  const settings = await loadProductionSettings(executor, order.workspaceId);
  const { operations } = await loadOrderOperations(executor, order.id);
  const short = shortBy(operations, operation, order.quantity);
  const problems = stateProblems(place);
  if (problems.length > 0) return { problems, short };
  problems.push(...(await waitingProblems(executor, place, settings)));
  // Someone who may edit the order passes the rest by saying why.
  if (input.overrideReason?.trim()) return { problems, short };

  const values = {
    operation: operation.name,
    short,
    good: operation.goodQuantity,
    target: operation.targetQuantity,
  };
  const target = aboutOperation(operation.id);
  const reported = [
    operation.goodQuantity,
    operation.scrappedQuantity,
    operation.reworkedQuantity,
  ].some((quantity) => compareDecimal(quantity, "0") > 0);
  if (!reported) {
    problems.push({
      code: "nothing_reported",
      severity: "block",
      message: `Report the pieces made at "${operation.name}" first.`,
      values,
      target,
    });
  } else if (compareDecimal(short, "0") > 0) {
    problems.push({
      code: "finish_short",
      severity: settings.finishShort,
      message: `"${operation.name}" is ${plain(short)} short of ${plain(operation.targetQuantity)}.`,
      values,
      target,
    });
    if (settings.finishShort === "warn" && !input.shortReason?.trim()) {
      problems.push({
        code: "short_reason_required",
        severity: "block",
        message: "Say why it is finished short.",
        values,
        target,
      });
    }
  }
  problems.push(
    ...(await checkProblems(executor, operation)),
    ...(await instructionFinishProblems(executor, operation.id)),
  );
  return { problems, short };
}

/**
 * Adds the warnings passed here to the ones a later step of the posting
 * asks about, so one acknowledgement passes both.
 */
export async function withWarnings<T>(
  acknowledged: readonly PostingProblem[],
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (
      acknowledged.length > 0 &&
      error instanceof HTTPException &&
      (error.status === 409 || error.status === 422) &&
      error.res
    ) {
      const body = (await error.res
        .clone()
        .json()
        .catch(() => null)) as { problems?: PostingProblem[] } | null;
      if (Array.isArray(body?.problems)) {
        assertPreflight([...acknowledged, ...body.problems]);
      }
    }
    throw error;
  }
}

/**
 * Finishes the operation: checks its target, its steps and its instruction,
 * stops its timers, frees the ones after it and, after the last one,
 * receives what was made (receiveOutput) and completes the order.
 */
export async function finishOperation(
  context: PostingContext,
  input: Caller & {
    shortReason?: string | null;
    /**
     * Passes a required step or instruction, or finishes short where the
     * settings block it. The route checked work_order:update.
     */
    overrideReason?: string | null;
    /**
     * work_order:supervise: passing a required instruction that is not
     * finished also needs this, as finishing the run itself does.
     */
    maySupervise?: boolean;
  },
): Promise<void> {
  const { tx } = context;
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { order, operation } = place;
  // Pressing finish twice finishes once.
  if (operation.status === "done") return;

  if (input.overrideReason?.trim() && !input.maySupervise) {
    const open = await instructionFinishProblems(tx, operation.id);
    if (open.length > 0) {
      throw new HTTPException(403, {
        message:
          "Finishing with the work instruction's required steps open needs work_order:supervise",
      });
    }
  }
  const { problems, short } = await finishProblems(tx, place, input);
  const { acknowledged } = assertPreflight(
    problems,
    input.acknowledgedWarnings,
  );
  const at = input.at ?? new Date();
  const overrideReason = input.overrideReason?.trim() || null;
  const shortReason =
    compareDecimal(short, "0") > 0
      ? input.shortReason?.trim() || overrideReason
      : null;
  await stopOperationTimers(context, [operation.id], input.userId, at);
  await endStops(tx, [operation.id], at);
  const [finished] = await tx
    .update(workOrderOperationTable)
    .set({
      status: "done",
      startedAt: operation.startedAt ?? at,
      finishedAt: at,
      finishedBy: input.userId,
      shortReason,
    })
    .where(eq(workOrderOperationTable.id, operation.id))
    .returning();
  await remember(context, order, input.userId, "operation_finished", {
    operation: operation.name,
    ...(shortReason && { short, shortReason }),
    ...(overrideReason && { overrideReason }),
  });
  await rememberWarnings(context, order, input.userId, acknowledged);
  await refreshOperationReadiness(context, order.id);

  let current = await refreshOrderProgress(context, order);
  const { operations } = await loadOrderOperations(tx, order.id);
  if (operations.every((one) => ["done", "cancelled"].includes(one.status))) {
    // Done when the last of its operations was, however late that is told.
    const completedAt = new Date(
      Math.max(
        at.getTime(),
        ...operations.map((one) => one.finishedAt?.getTime() ?? 0),
      ),
    );
    current = await withWarnings(acknowledged, async () => {
      await receiveOutput(context, {
        order: current,
        userId: input.userId,
        postingDate:
          input.postingDay && completedAt.getTime() === at.getTime()
            ? input.postingDay
            : await workspaceToday(order.workspaceId, tx),
        acknowledgedWarnings: input.acknowledgedWarnings,
      });
      return changeWorkOrderStatus(context, {
        order: await loadWorkOrder(tx, order.workspaceId, order.id),
        to: "completed",
        userId: input.userId,
        completedAt,
      });
    });
  }
  announce(
    context,
    { order: current, operation: finished ?? operation },
    input.userId,
    WORK_ORDER_EVENTS.operationFinished,
  );
}

/** Opens a finished operation again, to add to it or correct it. */
export async function reopenOperation(
  context: PostingContext,
  input: Caller & { reason?: string | null },
): Promise<void> {
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { order, operation } = place;
  if (operation.status !== "done") return;
  assertPreflight(
    stateProblems(place).filter(({ code }) => code !== "operation_finished"),
  );
  const [reopened] = await context.tx
    .update(workOrderOperationTable)
    .set({
      status: "paused",
      finishedAt: null,
      finishedBy: null,
      shortReason: null,
    })
    .where(eq(workOrderOperationTable.id, operation.id))
    .returning();
  const reason = input.reason?.trim();
  await remember(context, order, input.userId, "operation_reopened", {
    operation: operation.name,
    ...(reason && { reason }),
  });
  await refreshOperationReadiness(context, order.id);
  announce(context, { order, operation: reopened ?? operation }, input.userId);
}

/** Stops every production timer of the caller and finishes nothing. */
export async function endShift(
  context: PostingContext,
  input: { workspaceId: string; userId: string; at?: Date },
): Promise<{ stopped: number }> {
  await lockOrdersOfTime(
    context.tx,
    and(
      eq(timeEntryTable.userId, input.userId),
      isNull(timeEntryTable.endTime),
    ),
  );
  const running = await ownProductionTimers(context.tx, input);
  await closeEntries(context, running, {
    at: input.at ?? new Date(),
    userId: input.userId,
  });
  await clockOutAtShiftEnd(context, input);
  return { stopped: running.length };
}

/**
 * Work on the order ends for everyone: every timer of its operations stops,
 * the machines' too. "paused" leaves them to go on later; "done" and
 * "cancelled" close what is still open. The order is locked by the caller,
 * who moves its status and receives what was made.
 */
export async function stopOrderWork(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    userId: string;
    to: "paused" | "done" | "cancelled";
    /** "paused": why. */
    reason?: StopReason;
  },
): Promise<void> {
  const { order, userId, to } = input;
  const operations = await context.tx
    .select({
      id: workOrderOperationTable.id,
      workspaceId: workOrderOperationTable.workspaceId,
      workCenterId: workOrderOperationTable.workCenterId,
      status: workOrderOperationTable.status,
    })
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, order.id));
  const at = new Date();
  await stopOrderTimers(context, order.id, userId);
  if (to === "paused") {
    await recordStops(context, {
      operations: operations.filter(({ status }) => status === "in_progress"),
      userId,
      at,
      reason: input.reason ?? {},
    });
  } else {
    await endStops(
      context.tx,
      operations.map(({ id }) => id),
      at,
    );
  }
  // Work reported without a timer runs too.
  const open: WorkOrderOperationStatus[] =
    to === "paused"
      ? ["in_progress"]
      : ["waiting", "ready", "in_progress", "paused"];
  await context.tx
    .update(workOrderOperationTable)
    .set(
      to === "paused"
        ? { status: to }
        : { status: to, finishedAt: new Date(), finishedBy: userId },
    )
    .where(
      and(
        eq(workOrderOperationTable.workOrderId, order.id),
        inArray(workOrderOperationTable.status, open),
      ),
    );
}

/**
 * After a completed order is open again: the operations nothing waits for
 * go back to paused, so pieces can be reported there.
 */
export async function reopenLastOperations(
  context: PostingContext,
  input: { order: WorkOrderRow; userId: string },
): Promise<void> {
  const { operations, links } = await loadOrderOperations(
    context.tx,
    input.order.id,
  );
  const ids = lastOperations(operations, links)
    .filter(({ status }) => status === "done")
    .map(({ id }) => id);
  if (ids.length === 0) return;
  await context.tx
    .update(workOrderOperationTable)
    .set({
      status: "paused",
      finishedAt: null,
      finishedBy: null,
      shortReason: null,
    })
    .where(inArray(workOrderOperationTable.id, ids));
}
