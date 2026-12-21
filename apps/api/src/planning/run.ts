import {
  and,
  desc,
  eq,
  gt,
  inArray,
  lt,
  ne,
  notInArray,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type PlanningReason,
  plannedOrderTable,
  planningActionTable,
  planningRunTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Transaction } from "../utils/posting";
import { daysBetween, mondayOf } from "./dates";
import { type PlanAction, type PlanResult, plan } from "./engine";
import { loadPlanFacts } from "./load";
import { lockPlanning, publishPlanningChange } from "./platform";
import { PLANNING_RUN_EVENT, type PlanningRunEvent } from "./types";

// One planning run of a whole workspace: read, plan in memory, save as a
// diff. One run at a time per workspace: a run started while another goes
// is refused; the save takes the planning lock and checks that no newer run
// saved first and nobody changed a planned order since the facts were read.

/** A run still "running" after this lost its instance. */
export const LOST_AFTER_MS = 10 * 60_000;
export const KEEP_RUNS = 30;
const KEEP_DECIDED_MS = 30 * 86_400_000;
const ROWS = 400;
const TRIES = 3;

export const RUN_BUSY =
  "A planning run is going now. Wait until it ends, then run again.";

const round = (value: number) => (Math.round(value * 1e6) / 1e6).toString();

function chunks<T>(rows: readonly T[], size = ROWS): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < rows.length; at += size) {
    out.push(rows.slice(at, at + size));
  }
  return out;
}

/** The key a stored suggestion would get: kind, item, site, week, index. */
export function plannedKeys(
  rows: readonly {
    id: string;
    kind: string;
    itemId: string;
    siteId: string;
    dueDate: string;
    planKey: string | null;
  }[],
): Map<string, string> {
  const keys = new Map<string, string>();
  for (const row of rows) {
    keys.set(
      row.planKey ??
        `${row.kind}:${row.itemId}:${row.siteId}:${mondayOf(row.dueDate)}:0`,
      row.id,
    );
  }
  return keys;
}

type Snapshot = Map<string, number>;

async function plannedSnapshot(
  executor: Pick<Transaction, "select">,
  workspaceId: string,
): Promise<Snapshot> {
  const rows = await executor
    .select({
      id: plannedOrderTable.id,
      updatedAt: plannedOrderTable.updatedAt,
    })
    .from(plannedOrderTable)
    .where(eq(plannedOrderTable.workspaceId, workspaceId));
  return new Map(rows.map((row) => [row.id, +row.updatedAt]));
}

const sameSnapshot = (a: Snapshot, b: Snapshot) =>
  a.size === b.size && [...a].every(([id, at]) => b.get(id) === at);

async function savePlan(
  tx: Transaction,
  input: {
    workspaceId: string;
    runId: string;
    result: PlanResult;
    toleranceDays: number;
    keptIds: ReadonlySet<string>;
  },
) {
  const { workspaceId, runId, result, toleranceDays } = input;
  const now = new Date();

  // Planned orders: the suggestions people did not keep are rewritten; a
  // suggestion with the same key keeps its row (and its worklist line).
  const stored = await tx
    .select()
    .from(plannedOrderTable)
    .where(
      and(
        eq(plannedOrderTable.workspaceId, workspaceId),
        eq(plannedOrderTable.status, "planned"),
      ),
    );
  const loose = stored.filter((row) => !input.keptIds.has(row.id));
  const byKey = plannedKeys(loose);
  const idOfKey = new Map<string, string>();
  const updates: { id: string; order: PlanResult["orders"][number] }[] = [];
  const inserts: PlanResult["orders"][number][] = [];
  for (const order of result.orders) {
    const id = byKey.get(order.key);
    if (id) {
      byKey.delete(order.key);
      idOfKey.set(order.key, id);
      updates.push({ id, order });
    } else {
      inserts.push(order);
    }
  }
  const gone = [...byKey.values()];
  for (const ids of chunks(gone)) {
    await tx
      .delete(plannedOrderTable)
      .where(inArray(plannedOrderTable.id, ids));
  }
  for (const { id, order } of updates) {
    await tx
      .update(plannedOrderTable)
      .set({
        quantity: round(order.quantity),
        dueDate: order.dueDate,
        releaseDate: order.releaseDate,
        supplierId: order.supplierId,
        reason: order.reason,
        planKey: order.key,
        runId,
        updatedAt: now,
      })
      .where(eq(plannedOrderTable.id, id));
  }
  for (const part of chunks(inserts)) {
    const written = await tx
      .insert(plannedOrderTable)
      .values(
        part.map((order) => ({
          workspaceId,
          itemId: order.itemId,
          siteId: order.siteId,
          kind: order.kind,
          status: "planned" as const,
          planKey: order.key,
          quantity: round(order.quantity),
          dueDate: order.dueDate,
          releaseDate: order.releaseDate,
          supplierId: order.supplierId,
          reason: order.reason,
          runId,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .returning({
        id: plannedOrderTable.id,
        planKey: plannedOrderTable.planKey,
      });
    for (const row of written) {
      if (row.planKey) idOfKey.set(row.planKey, row.id);
    }
  }

  // Actions as a diff on their key.
  const existing = await tx
    .select()
    .from(planningActionTable)
    .where(eq(planningActionTable.workspaceId, workspaceId));
  const byActionKey = new Map(existing.map((row) => [row.key, row]));
  const seen = new Set<string>();
  const targetOf = (action: PlanAction) => {
    const target = action.target;
    return {
      plannedOrderId:
        target.type === "new"
          ? (idOfKey.get(target.key) ?? null)
          : target.type === "planned_order"
            ? target.id
            : null,
      workOrderId: target.type === "work_order" ? target.id : null,
      purchaseOrderLineId:
        target.type === "purchase_order_line" ? target.id : null,
    };
  };
  const fresh: (typeof planningActionTable.$inferInsert)[] = [];
  for (const action of result.actions) {
    if (seen.has(action.key)) continue;
    seen.add(action.key);
    const targets = targetOf(action);
    if (action.target.type === "new" && !targets.plannedOrderId) continue;
    const values = {
      itemId: action.itemId,
      siteId: action.siteId,
      kind: action.kind,
      ...targets,
      quantity: round(action.quantity),
      currentDate: action.currentDate,
      suggestedDate: action.suggestedDate,
      reason: action.reason as PlanningReason,
      runId,
      updatedAt: now,
    };
    const before = byActionKey.get(action.key);
    if (!before) {
      fresh.push({ ...values, workspaceId, key: action.key, createdAt: now });
      continue;
    }
    // A dismissal holds while the suggestion stays the same.
    const stillDismissed =
      before.status === "dismissed" &&
      before.dismissedQuantity !== null &&
      Math.abs(Number(before.dismissedQuantity) - action.quantity) < 1e-6 &&
      (before.dismissedDate === null || action.suggestedDate === null
        ? // A cancel has no date: none then and none now is the same.
          before.dismissedDate === action.suggestedDate
        : Math.abs(daysBetween(before.dismissedDate, action.suggestedDate)) <=
          toleranceDays);
    await tx
      .update(planningActionTable)
      .set({
        ...values,
        ...(before.status === "dismissed" && stillDismissed
          ? {}
          : {
              status: "open" as const,
              decidedBy: null,
              decidedAt: null,
              dismissedQuantity: null,
              dismissedDate: null,
            }),
      })
      .where(eq(planningActionTable.id, before.id));
  }
  for (const part of chunks(fresh)) {
    await tx.insert(planningActionTable).values(part);
  }
  // Suggestions that are gone; what people applied stays a while.
  const stale = existing
    .filter((row) => !seen.has(row.key) && row.status !== "applied")
    .map((row) => row.id);
  for (const ids of chunks(stale)) {
    await tx
      .delete(planningActionTable)
      .where(inArray(planningActionTable.id, ids));
  }
  await tx
    .delete(planningActionTable)
    .where(
      and(
        eq(planningActionTable.workspaceId, workspaceId),
        eq(planningActionTable.status, "applied"),
        lt(planningActionTable.decidedAt, new Date(+now - KEEP_DECIDED_MS)),
      ),
    );
  return {
    plannedOrders: result.orders.length + input.keptIds.size,
    actions: seen.size,
  };
}

const failureOf = (error: unknown) =>
  error instanceof HTTPException
    ? error.message
    : error instanceof Error
      ? error.message.slice(0, 500)
      : "Unknown error";

const isLockTimeout = (error: unknown) => {
  const raised = error as { code?: string; cause?: { code?: string } };
  return (raised?.cause?.code ?? raised?.code) === "55P03";
};

/** A run that is going on now (not lost), if any. */
export async function runningNow(workspaceId: string) {
  const [row] = await db
    .select({ id: planningRunTable.id, startedAt: planningRunTable.startedAt })
    .from(planningRunTable)
    .where(
      and(
        eq(planningRunTable.workspaceId, workspaceId),
        eq(planningRunTable.status, "running"),
        gt(planningRunTable.startedAt, new Date(Date.now() - LOST_AFTER_MS)),
      ),
    )
    .orderBy(desc(planningRunTable.startedAt))
    .limit(1);
  return row ?? null;
}

export type RunRow = typeof planningRunTable.$inferSelect;

/**
 * Plans the whole workspace and saves it. A person who starts a run while
 * another is going gets a 409; the nightly run simply skips.
 */
export async function runPlanning(input: {
  workspaceId: string;
  userId: string | null;
  trigger: "person" | "nightly";
}): Promise<RunRow> {
  const { workspaceId, userId, trigger } = input;
  // Runs whose instance went away are closed first.
  await db
    .update(planningRunTable)
    .set({
      status: "failed",
      error: "Stopped",
      finishedAt: sql`clock_timestamp()`,
    })
    .where(
      and(
        eq(planningRunTable.workspaceId, workspaceId),
        eq(planningRunTable.status, "running"),
        lt(planningRunTable.startedAt, new Date(Date.now() - LOST_AFTER_MS)),
      ),
    );
  if (await runningNow(workspaceId)) {
    throw new HTTPException(409, { message: RUN_BUSY });
  }
  const [run] = await db
    .insert(planningRunTable)
    .values({ workspaceId, trigger, startedBy: userId })
    .returning();
  if (!run) throw new Error("The planning run was not written");

  let finished: RunRow | undefined;
  try {
    for (let attempt = 1; ; attempt += 1) {
      const snapshot = await plannedSnapshot(db, workspaceId);
      const loaded = await loadPlanFacts(db, workspaceId);
      const result = plan(loaded.facts);
      const keptIds = new Set(loaded.facts.kept.map(({ id }) => id));
      const outcome = await db.transaction(async (tx) => {
        await lockPlanning(tx, workspaceId);
        const [newer] = await tx
          .select({ id: planningRunTable.id })
          .from(planningRunTable)
          .where(
            and(
              eq(planningRunTable.workspaceId, workspaceId),
              eq(planningRunTable.status, "done"),
              gt(planningRunTable.startedAt, run.startedAt),
            ),
          )
          .limit(1);
        if (newer) {
          const [row] = await tx
            .update(planningRunTable)
            .set({ status: "superseded", finishedAt: sql`clock_timestamp()` })
            .where(eq(planningRunTable.id, run.id))
            .returning();
          return { row, saved: false };
        }
        // Somebody firmed, changed or turned a planned order into an order
        // since the facts were read: plan again with what they did.
        if (!sameSnapshot(snapshot, await plannedSnapshot(tx, workspaceId))) {
          if (attempt < TRIES) return null;
        }
        const counts = await savePlan(tx, {
          workspaceId,
          runId: run.id,
          result,
          toleranceDays: loaded.settings.toleranceDays,
          keptIds,
        });
        const [row] = await tx
          .update(planningRunTable)
          .set({
            status: "done",
            finishedAt: sql`clock_timestamp()`,
            items: result.rows.length,
            ...counts,
          })
          .where(eq(planningRunTable.id, run.id))
          .returning();
        return { row, saved: true };
      });
      if (!outcome) continue;
      finished = outcome.row;
      if (outcome.saved && finished) {
        await publishEvent(PLANNING_RUN_EVENT, {
          workspaceId,
          userId,
          runId: run.id,
          plannedOrders: finished.plannedOrders,
          actions: finished.actions,
        } satisfies PlanningRunEvent);
      }
      break;
    }
  } catch (error) {
    if (!isLockTimeout(error)) {
      console.error(`Planning run failed for workspace ${workspaceId}:`, error);
    }
    const [row] = await db
      .update(planningRunTable)
      .set({
        status: "failed",
        finishedAt: sql`clock_timestamp()`,
        error: isLockTimeout(error) ? RUN_BUSY : failureOf(error),
      })
      .where(eq(planningRunTable.id, run.id))
      .returning();
    finished = row;
  }
  await db
    .delete(planningRunTable)
    .where(
      and(
        eq(planningRunTable.workspaceId, workspaceId),
        ne(planningRunTable.status, "running"),
        notInArray(
          planningRunTable.id,
          db
            .select({ id: planningRunTable.id })
            .from(planningRunTable)
            .where(eq(planningRunTable.workspaceId, workspaceId))
            .orderBy(desc(planningRunTable.startedAt))
            .limit(KEEP_RUNS),
        ),
      ),
    );
  await publishPlanningChange({
    workspaceId,
    recordType: "planning_run",
    recordId: run.id,
  });
  return finished ?? run;
}

export function listRuns(workspaceId: string) {
  return db
    .select()
    .from(planningRunTable)
    .where(eq(planningRunTable.workspaceId, workspaceId))
    .orderBy(desc(planningRunTable.startedAt))
    .limit(KEEP_RUNS);
}

/** Kept for the "x seconds ago" line: the newest run that saved. */
export async function lastSavedRun(workspaceId: string) {
  const [row] = await db
    .select()
    .from(planningRunTable)
    .where(
      and(
        eq(planningRunTable.workspaceId, workspaceId),
        eq(planningRunTable.status, "done"),
      ),
    )
    .orderBy(desc(planningRunTable.startedAt))
    .limit(1);
  return row ?? null;
}
