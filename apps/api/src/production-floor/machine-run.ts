import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { assertProjectTakesTime, guardNewTime } from "../costing/time-cost";
import { timeEntryTable } from "../database/schema";
import { WORK_ORDER_EVENTS } from "../production/types";
import { resolveDuration } from "../time-entry/duration";
import {
  assertPreflight,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { lockOperation } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import { type Place, startProblems } from "./gates";
import { announce } from "./notes";
import { beginWork } from "./operations";
import {
  lockOrdersOfTime,
  pauseIdleOperations,
  releaseOperationTime,
  settleOperationTime,
} from "./timers";

// Machine time that a machine's own signals report (machine-signal/), or
// that someone gives to an operation afterwards. The same gates, guards and
// costs as a machine timer a person starts.

/** Time can be added until the order's cost is settled. */
function orderProblems({ order, operation }: Place): PostingProblem[] {
  const values = { number: order.number, operation: operation.name };
  if (["draft", "closed", "cancelled"].includes(order.status)) {
    return [
      {
        code:
          order.status === "draft" ? "order_not_released" : "order_finished",
        severity: "block",
        message: `${order.number} is ${order.status}, so it takes no time.`,
        values: { ...values, status: order.status },
        target: { type: "work_order", id: order.id },
      },
    ];
  }
  if (operation.status !== "cancelled") return [];
  return [
    {
      code: "operation_cancelled",
      severity: "block",
      message: `"${operation.name}" is cancelled.`,
      values,
      target: { type: "work_order_operation", id: operation.id },
    },
  ];
}

/**
 * Records that the machine of `workCenterId` ran for an operation. Without
 * an end its timer runs on. A warning never stops a signal: nobody is there
 * to answer it.
 */
export async function recordMachineRun(
  context: PostingContext,
  input: {
    workspaceId: string;
    operationId: string;
    workCenterId: string;
    from: Date;
    to: Date | null;
    /** Who gave the time to the operation; null for the signals themselves. */
    userId: string | null;
  },
): Promise<{ timeEntryId: string }> {
  const { tx } = context;
  const { workCenterId, from, to } = input;
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { order, operation } = place;
  const problems = to
    ? orderProblems(place)
    : await startProblems(
        tx,
        place,
        await loadProductionSettings(tx, input.workspaceId),
      );
  // Two starts at one machine wait for each other (startOperation).
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`machine_timer:${workCenterId}`}))`,
  );
  const [other] = await tx
    .select({ id: timeEntryTable.id })
    .from(timeEntryTable)
    .where(
      and(
        eq(timeEntryTable.workCenterId, workCenterId),
        eq(timeEntryTable.workKind, "machine"),
        to ? lt(timeEntryTable.startTime, to) : undefined,
        or(isNull(timeEntryTable.endTime), gt(timeEntryTable.endTime, from)),
      ),
    )
    .limit(1);
  if (other) {
    problems.push({
      code: "machine_time_overlaps",
      severity: "block",
      message: "The machine already has time recorded in this period.",
      target: { type: "work_center", id: workCenterId },
    });
  }
  assertPreflight(problems.filter(({ severity }) => severity === "block"));
  await assertProjectTakesTime(tx, order.taskId, to ?? undefined);
  await guardNewTime(tx, order.taskId, from);

  const [entry] = await tx
    .insert(timeEntryTable)
    .values({
      taskId: order.taskId,
      userId: null,
      description: "",
      startTime: from,
      endTime: to,
      duration: resolveDuration(from, to ?? undefined),
      billable: false,
      operationId: operation.id,
      workKind: "machine",
      workCenterId,
    })
    .returning({ id: timeEntryTable.id });
  if (!entry) {
    throw new HTTPException(500, { message: "Failed to record the time" });
  }
  const starts = !to || ["waiting", "ready"].includes(operation.status);
  const begun =
    starts && ["released", "in_progress"].includes(order.status)
      ? await beginWork(context, place, {
          userId: input.userId,
          at: from,
          running: !to,
        })
      : place;
  if (to) {
    await settleOperationTime(context, {
      entryIds: [entry.id],
      userId: input.userId,
    });
  }
  announce(
    context,
    begun,
    input.userId,
    to ? undefined : WORK_ORDER_EVENTS.operationStarted,
  );
  return { timeEntryId: entry.id };
}

/** Takes a recorded run off its operation again, with its cost. */
export async function removeMachineRun(
  context: PostingContext,
  input: { workspaceId: string; timeEntryId: string; userId: string },
): Promise<void> {
  const { tx } = context;
  const mine = eq(timeEntryTable.id, input.timeEntryId);
  await lockOrdersOfTime(tx, mine);
  const [entry] = await tx
    .select({ operationId: timeEntryTable.operationId })
    .from(timeEntryTable)
    .where(mine)
    .for("update");
  // Someone already deleted it.
  if (!entry) return;
  if (entry.operationId) {
    const place = await lockOperation(
      context,
      input.workspaceId,
      entry.operationId,
    );
    assertPreflight(
      orderProblems(place).filter(
        ({ target }) => target?.type === "work_order",
      ),
    );
  }
  const operationId = await releaseOperationTime(context, {
    entryId: input.timeEntryId,
    userId: input.userId,
  });
  await tx.delete(timeEntryTable).where(mine);
  if (operationId) await pauseIdleOperations(context, [operationId]);
}
