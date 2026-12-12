import {
  and,
  desc,
  eq,
  inArray,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  scheduleOperationTable,
  scheduleOrderTable,
  scheduleReservationTable,
  scheduleRunTable,
} from "../database/schema";
import type { Transaction } from "../utils/posting";
import type { RunTrigger } from "./codes";
import { type ComputedPlan, computePlan } from "./compute";
import { inChunks } from "./group";
import { announceLateness } from "./lateness";
import { loadScheduleFacts } from "./load";
import { publishScheduleChange } from "./platform";

// Makes the plan and writes it down. Only the schedule's own tables are
// written: what a person set there (deadline, pins) and the order's dates and
// ranks stay. One run at a time per workspace, whatever instance it is on.

const ROWS = 500;
const KEEP_RUNS_MS = 14 * 86_400_000;
/** A run that has not ended by then never will: its instance is gone. */
const LOST_AFTER_MS = 10 * 60_000;
const WAIT_FOR_OTHER = "20s";

export type RunOutcome = "done" | "busy" | "failed";

const orders = scheduleOrderTable;
const operations = scheduleOperationTable;
const runs = scheduleRunTable;

const date = (at: number | null) => (at === null ? null : new Date(at));

const raisedCode = (error: unknown) =>
  (error as { cause?: { code?: string }; code?: string })?.cause?.code ??
  (error as { code?: string })?.code;

/** Waits for a run under way when somebody asked; otherwise gives up. */
async function lockPlanner(
  tx: Transaction,
  workspaceId: string,
  wait: boolean,
): Promise<boolean> {
  const key = sql`hashtextextended(${`schedule:${workspaceId}`}, 0)`;
  if (wait) {
    await tx.execute(sql.raw(`set local lock_timeout = '${WAIT_FOR_OTHER}'`));
    await tx.execute(sql`select pg_advisory_xact_lock(${key})`);
    await tx.execute(sql.raw("set local lock_timeout = default"));
    return true;
  }
  const { rows } = await tx.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_xact_lock(${key}) as locked`,
  );
  return rows[0]?.locked === true;
}

async function writePlan(
  tx: Transaction,
  input: {
    workspaceId: string;
    runId: string;
    readAt: Date;
    plan: ComputedPlan;
    orderOf: ReadonlyMap<string, string>;
  },
) {
  const { workspaceId, runId, readAt, plan, orderOf } = input;
  await inChunks(
    [...plan.orders].sort(([a], [b]) => (a < b ? -1 : 1)),
    (chunk) =>
      tx
        .insert(orders)
        .values(
          chunk.map(([workOrderId, row]) => ({
            workOrderId,
            workspaceId,
            projectedStartAt: date(row.start),
            projectedEndAt: date(row.end),
            lateSince: row.late ? readAt : null,
            runId,
          })),
        )
        .onConflictDoUpdate({
          target: orders.workOrderId,
          set: {
            projectedStartAt: sql`excluded.projected_start_at`,
            projectedEndAt: sql`excluded.projected_end_at`,
            // Since the first plan that said so.
            lateSince: sql`case when excluded.late_since is not null then coalesce(${orders.lateSince}, excluded.late_since) end`,
            runId,
            // What changed after the facts were read waits for the next run.
            staleAt: sql`case when ${orders.staleAt} > ${readAt} then ${orders.staleAt} end`,
            staleReason: sql`case when ${orders.staleAt} > ${readAt} then ${orders.staleReason} end`,
            updatedAt: readAt,
          },
        })
        .returning({ id: orders.workOrderId }),
    ROWS,
  );
  await inChunks(
    [...plan.operations].sort(([a], [b]) => (a < b ? -1 : 1)),
    (chunk) =>
      tx
        .insert(operations)
        .values(
          chunk.map(([operationId, row]) => ({
            operationId,
            workspaceId,
            workOrderId: orderOf.get(operationId) as string,
            workCenterId: row.centerId,
            projectedStartAt: date(row.start),
            projectedEndAt: date(row.end),
            suggestedRank: row.rank,
            delay: row.delay?.code ?? null,
            delayParams: row.delay?.params ?? null,
            needBy: date(row.needBy),
            runId,
          })),
        )
        .onConflictDoUpdate({
          target: operations.operationId,
          set: {
            workCenterId: sql`excluded.work_center_id`,
            projectedStartAt: sql`excluded.projected_start_at`,
            projectedEndAt: sql`excluded.projected_end_at`,
            suggestedRank: sql`excluded.suggested_rank`,
            delay: sql`excluded.delay`,
            delayParams: sql`excluded.delay_params`,
            needBy: sql`case when ${operations.needByPinned} then ${operations.needBy} else excluded.need_by end`,
            runId,
            updatedAt: readAt,
          },
        })
        .returning({ id: operations.operationId }),
    ROWS,
  );
  // What is finished, paused or back to a draft has no place any more; what
  // people set on it stays for when it comes back.
  await tx
    .update(orders)
    .set({
      projectedStartAt: null,
      projectedEndAt: null,
      lateSince: null,
      staleAt: sql`case when ${orders.staleAt} > ${readAt} then ${orders.staleAt} end`,
      staleReason: sql`case when ${orders.staleAt} > ${readAt} then ${orders.staleReason} end`,
      runId,
    })
    .where(
      and(
        eq(orders.workspaceId, workspaceId),
        sql`${orders.runId} is distinct from ${runId}`,
      ),
    );
  await tx
    .update(operations)
    .set({
      projectedStartAt: null,
      projectedEndAt: null,
      suggestedRank: null,
      delay: null,
      delayParams: null,
      needBy: sql`case when ${operations.needByPinned} then ${operations.needBy} end`,
      runId,
    })
    .where(
      and(
        eq(operations.workspaceId, workspaceId),
        sql`${operations.runId} is distinct from ${runId}`,
      ),
    );
  await tx
    .delete(scheduleReservationTable)
    .where(eq(scheduleReservationTable.workspaceId, workspaceId));
  const bars = [...plan.operations].flatMap(([operationId, row]) =>
    row.centerId
      ? row.bars.map((bar) => ({
          workspaceId,
          runId,
          operationId,
          workOrderId: orderOf.get(operationId) as string,
          workCenterId: row.centerId as string,
          userId: bar.personId,
          startAt: new Date(bar.start),
          endAt: new Date(bar.end),
          workMinutes: ((bar.end - bar.start) / 60_000).toFixed(3),
        }))
      : [],
  );
  await inChunks(
    bars,
    (chunk) =>
      tx
        .insert(scheduleReservationTable)
        .values(chunk)
        .returning({ id: scheduleReservationTable.id }),
    ROWS,
  );
}

async function planOnce(input: {
  workspaceId: string;
  runId: string;
  wait: boolean;
}) {
  const { workspaceId, runId } = input;
  return db.transaction(async (tx) => {
    if (!(await lockPlanner(tx, workspaceId, input.wait))) return null;
    // The database's clock, as the marks of what changed use it too.
    const { rows } = await tx.execute<{ now: number }>(
      sql`select floor(extract(epoch from clock_timestamp()) * 1000)::float8 as now`,
    );
    const readAt = new Date(rows[0]?.now ?? Date.now());
    const wereLate = new Set(
      (
        await tx
          .select({ id: orders.workOrderId })
          .from(orders)
          .where(
            and(
              eq(orders.workspaceId, workspaceId),
              sql`${orders.lateSince} is not null`,
            ),
          )
      ).map(({ id }) => id),
    );
    const facts = await loadScheduleFacts(tx, {
      workspaceId,
      now: readAt.getTime(),
    });
    const plan = computePlan(facts);
    const orderOf = new Map(
      facts.operations.map(({ id, orderId }) => [id, orderId]),
    );
    await writePlan(tx, { workspaceId, runId, readAt, plan, orderOf });
    const late = [...plan.orders].filter(([, row]) => row.late);
    await tx
      .update(runs)
      .set({
        outcome: "done",
        orders: plan.orders.size,
        operations: plan.operations.size,
        late: late.length,
        // By the clock of the reads: changes after it are not in the plan.
        startedAt: readAt,
        finishedAt: sql`clock_timestamp()`,
      })
      .where(eq(runs.id, runId));
    return {
      turnedLate: late.map(([id]) => id).filter((id) => !wereLate.has(id)),
      backOnTime: [...plan.orders].flatMap(([id, row]) =>
        !row.late && wereLate.has(id) ? id : [],
      ),
    };
  });
}

async function tidyRuns(workspaceId: string, runId: string) {
  await db
    .update(runs)
    .set({ outcome: "failed", finishedAt: new Date() })
    .where(
      and(
        eq(runs.workspaceId, workspaceId),
        eq(runs.outcome, "running"),
        ne(runs.id, runId),
        lt(runs.startedAt, new Date(Date.now() - LOST_AFTER_MS)),
      ),
    );
  const newest = db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.workspaceId, workspaceId), eq(runs.outcome, "done")))
    .orderBy(desc(runs.startedAt))
    .limit(1);
  await db
    .delete(runs)
    .where(
      and(
        eq(runs.workspaceId, workspaceId),
        notInArray(runs.id, newest),
        or(
          inArray(runs.outcome, ["superseded"]),
          lt(runs.startedAt, new Date(Date.now() - KEEP_RUNS_MS)),
        ),
      ),
    );
}

/**
 * Plans the workspace again. "busy": another run holds the planner, and what
 * changed is still marked, so the next one takes it.
 */
export async function runPlan(input: {
  workspaceId: string;
  trigger: RunTrigger;
  userId: string | null;
}): Promise<RunOutcome> {
  const { workspaceId, trigger, userId } = input;
  const [run] = await db
    .insert(runs)
    .values({ workspaceId, trigger, startedBy: userId })
    .returning({ id: runs.id });
  if (!run) return "failed";
  const attempt = () =>
    planOnce({ workspaceId, runId: run.id, wait: trigger === "person" });
  let made: Awaited<ReturnType<typeof attempt>>;
  try {
    made = await attempt().catch((error) => {
      // An order or operation was deleted between the reading and the
      // writing, or two writers met: the facts are read again, once.
      if (!["23503", "40P01", "40001"].includes(raisedCode(error) ?? "")) {
        throw error;
      }
      return attempt();
    });
  } catch (error) {
    const busy = raisedCode(error) === "55P03";
    await db
      .update(runs)
      .set({
        outcome: busy ? "superseded" : "failed",
        finishedAt: new Date(),
        // For the operator's log, not for screens: the code alone.
        error: busy ? null : (raisedCode(error) ?? "error"),
      })
      .where(eq(runs.id, run.id));
    if (busy) return "busy";
    console.error("schedule: a plan failed", error);
    return "failed";
  }
  if (!made) {
    await db
      .update(runs)
      .set({ outcome: "superseded", finishedAt: new Date() })
      .where(eq(runs.id, run.id));
    return "busy";
  }
  await publishScheduleChange({
    workspaceId,
    recordType: "schedule",
    recordId: run.id,
  });
  // Neither of these may undo a plan that stands.
  await announceLateness(workspaceId, made).catch((error) => {
    console.error("schedule: failed to tell about late orders", error);
  });
  await tidyRuns(workspaceId, run.id).catch((error) => {
    console.error("schedule: failed to clean up old runs", error);
  });
  return "done";
}

/** A person asked: an answer, not a code. */
export async function runPlanNow(workspaceId: string, userId: string) {
  const outcome = await runPlan({ workspaceId, trigger: "person", userId });
  if (outcome === "busy") {
    throw new HTTPException(409, {
      message: "Another plan is still being made. Try again in a moment.",
    });
  }
  if (outcome === "failed") {
    throw new HTTPException(500, { message: "The plan could not be made." });
  }
}
