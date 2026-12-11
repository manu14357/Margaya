import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  processWorkCenterTable,
  projectTable,
  taskTable,
  timeEntryTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import {
  assertPreflight,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { lockOperation } from "../work-order/service";
import { announceAssignment } from "./assignment";
import { QUEUE_ORDER } from "./cards";
import { stateProblems } from "./gates";
import { announce, remember } from "./notes";

// Where an operation is done, by whom, and its place in the queue. A ranked
// card keeps the place people gave it; the rest follow by priority and due
// date. Costs nothing on the order: a supervisor does this all day.

export type QueuePosition =
  | { before: string }
  | { after: string }
  | "first"
  | "last"
  | "auto";

export type Dispatch = {
  workspaceId: string;
  userId: string;
  operationId: string;
  workCenterId?: string | null;
  assigneeId?: string | null;
  position?: QueuePosition;
};

const operations = workOrderOperationTable;
const RANK_STEP = 1024;
const bad = (message: string) => new HTTPException(400, { message });

/** An active work center that runs the operation's process. */
async function assertWorkCenter(
  executor: Executor,
  operation: typeof operations.$inferSelect,
  workCenterId: string,
): Promise<string> {
  const [center] = await executor
    .select({ name: workCenterTable.name, active: workCenterTable.active })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.id, workCenterId),
        eq(workCenterTable.workspaceId, operation.workspaceId),
      ),
    )
    .limit(1);
  if (!center) throw bad("workCenterId: unknown work center");
  if (!center.active) throw bad(`workCenterId: ${center.name} is not active`);
  if (operation.processId) {
    // A process without any work center may run everywhere.
    const links = await executor
      .select({ workCenterId: processWorkCenterTable.workCenterId })
      .from(processWorkCenterTable)
      .where(eq(processWorkCenterTable.processId, operation.processId));
    if (
      links.length > 0 &&
      !links.some((link) => link.workCenterId === workCenterId)
    ) {
      assertPreflight([
        {
          code: "process_elsewhere",
          severity: "block",
          message: `${center.name} doesn't run this process.`,
          values: { workCenter: center.name },
          target: { type: "work_order_operation", id: operation.id },
        },
      ]);
    }
  }
  return center.name;
}

async function timersProblem(
  executor: Executor,
  operation: { id: string; name: string },
): Promise<PostingProblem[]> {
  const [running] = await executor
    .select({ id: timeEntryTable.id })
    .from(timeEntryTable)
    .where(
      and(
        eq(timeEntryTable.operationId, operation.id),
        isNull(timeEntryTable.endTime),
      ),
    )
    .limit(1);
  if (!running) return [];
  return [
    {
      code: "timers_running",
      severity: "block",
      message: `Someone is working on "${operation.name}". Pause it before it moves.`,
      values: { operation: operation.name },
      target: { type: "work_order_operation", id: operation.id },
    },
  ];
}

/** The open operations of a work center, in the order it takes them. */
async function queueOf(
  executor: Executor,
  workspaceId: string,
  workCenterId: string | null,
) {
  return executor
    .select({ id: operations.id, rank: operations.dispatchRank })
    .from(operations)
    .innerJoin(workOrderTable, eq(workOrderTable.id, operations.workOrderId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(operations.workspaceId, workspaceId),
        workCenterId === null
          ? isNull(operations.workCenterId)
          : eq(operations.workCenterId, workCenterId),
        inArray(operations.status, [
          "waiting",
          "ready",
          "in_progress",
          "paused",
        ]),
        inArray(workOrderTable.status, ["released", "in_progress", "paused"]),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .orderBy(...QUEUE_ORDER);
}

/**
 * The ranks that put `id` at its place: its own one, and those of the cards
 * above it that had none, because ranked cards come first. Ranks that run
 * out of room between two neighbours are given out again.
 */
export function ranksFor(
  queue: readonly { id: string; rank: number | null }[],
  id: string,
  position: Exclude<QueuePosition, "auto">,
): Map<string, number> | null {
  const others = queue.filter((card) => card.id !== id);
  let index = others.length;
  if (position === "first") index = 0;
  else if (position !== "last") {
    const next = "before" in position ? position.before : position.after;
    index = others.findIndex((card) => card.id === next);
    if (index < 0) return null;
    if ("after" in position) index += 1;
  }
  const above = others.slice(0, index);
  const below = others[index]?.rank ?? null;
  const ranks = new Map<string, number>();
  let last: number | null = null;
  for (const card of above) {
    if (card.rank === null) {
      last = (last ?? 0) + RANK_STEP;
      ranks.set(card.id, last);
    } else last = card.rank;
  }
  let own: number;
  if (below === null) own = (last ?? 0) + RANK_STEP;
  else if (last === null) own = below - RANK_STEP;
  else own = (last + below) / 2;
  const fits = (last === null || own > last) && (below === null || own < below);
  if (fits) return ranks.set(id, own);
  ranks.clear();
  const ordered = [...above.map((card) => card.id), id];
  for (const card of others.slice(index)) {
    if (card.rank !== null) ordered.push(card.id);
  }
  ordered.forEach((card, place) => {
    ranks.set(card, (place + 1) * RANK_STEP);
  });
  return ranks;
}

async function rank(
  context: PostingContext,
  operation: typeof operations.$inferSelect,
  workCenterId: string | null,
  position: QueuePosition,
): Promise<void> {
  const { tx } = context;
  const { workspaceId, id } = operation;
  const write = (card: string, value: number | null) =>
    tx
      .update(operations)
      // A place in the queue is not an edit of the operation.
      .set({ dispatchRank: value, updatedAt: sql`${operations.updatedAt}` })
      .where(eq(operations.id, card));
  if (position === "auto") {
    await write(id, null);
    return;
  }
  const ranks = ranksFor(
    await queueOf(tx, workspaceId, workCenterId),
    id,
    position,
  );
  if (!ranks) throw bad("position: that operation is not in this queue");
  for (const [card, value] of [...ranks].sort(([a], [b]) => (a < b ? -1 : 1))) {
    await write(card, value);
  }
}

/**
 * Two people ordering one queue wait for each other here, before either of
 * them holds an order.
 */
async function lockQueue(tx: PostingContext["tx"], input: Dispatch) {
  let { workCenterId } = input;
  if (workCenterId === undefined) {
    const [now] = await tx
      .select({ workCenterId: operations.workCenterId })
      .from(operations)
      .where(eq(operations.id, input.operationId))
      .limit(1);
    workCenterId = now?.workCenterId ?? null;
  }
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`dispatch:${input.workspaceId}:${workCenterId ?? ""}`}))`,
  );
}

/** Moves an operation to a work center, a person or a place in the queue. */
export async function dispatchOperation(
  context: PostingContext,
  input: Dispatch,
): Promise<void> {
  const { tx } = context;
  if (input.position && input.position !== "auto") await lockQueue(tx, input);
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { order, operation } = place;
  // Work is planned from the draft on; only finished work stays put.
  assertPreflight(
    stateProblems(place).filter(
      ({ code }) => code !== "order_not_released" && code !== "order_paused",
    ),
  );

  const changes: Record<string, string | null> = {};
  const workCenterId =
    input.workCenterId === undefined
      ? operation.workCenterId
      : input.workCenterId;
  const moves = workCenterId !== operation.workCenterId;
  if (moves) {
    assertPreflight(await timersProblem(tx, operation));
    const [old] = operation.workCenterId
      ? await tx
          .select({ name: workCenterTable.name })
          .from(workCenterTable)
          .where(eq(workCenterTable.id, operation.workCenterId))
          .limit(1)
      : [];
    changes.workCenter = workCenterId
      ? await assertWorkCenter(tx, operation, workCenterId)
      : null;
    changes.oldWorkCenter = old?.name ?? null;
  }
  const assigns =
    input.assigneeId !== undefined && input.assigneeId !== operation.assigneeId;
  if (assigns && input.assigneeId) {
    const readers = await memberIdsWith(order.workspaceId, {
      work_order: ["read"],
    });
    const allowed = readers.includes(input.assigneeId)
      ? await usersWhoCanSeeProject(order.projectId, [input.assigneeId])
      : new Set<string>();
    if (!allowed.has(input.assigneeId)) {
      assertPreflight([
        {
          code: "assignee_no_access",
          severity: "block",
          message: "This person can't see the order.",
          target: { type: "work_order_operation", id: operation.id },
        },
      ]);
    }
  }
  const [updated = operation] =
    moves || assigns
      ? await tx
          .update(operations)
          .set({
            ...(moves && {
              workCenterId,
              // Its place was one in the queue it leaves.
              dispatchRank: null,
            }),
            ...(assigns && { assigneeId: input.assigneeId }),
          })
          .where(eq(operations.id, operation.id))
          .returning()
      : [operation];
  if (input.position)
    await rank(context, updated, workCenterId, input.position);
  if (moves) {
    await remember(context, order, input.userId, "operation_moved", {
      operation: operation.name,
      ...changes,
    });
  }
  announce(context, { order, operation: updated }, input.userId);
  if (assigns) {
    await announceAssignment(context, {
      order,
      operation: updated,
      previousAssigneeId: operation.assigneeId,
      userId: input.userId,
    });
  }
}
