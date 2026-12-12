import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import db from "../database";
import {
  scheduleOperationTable,
  scheduleOrderTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { PostingContext } from "../utils/posting";
import type { StaleReason } from "./codes";
import { planSoon } from "./debounce";
import { PLANNED_STATUSES } from "./load";
import { isScheduleAppOn } from "./platform";

// The plan as other folders use it. It only suggests: it never writes an
// order's own dates or ranks, which belong to people.

export type ReplanCause = {
  reason: StaleReason;
  /** The one that changed; left out: every planned order. */
  workOrderId?: string;
  /** Those the plan has at this work center. */
  workCenterId?: string;
};

/** Notes on the orders that the plan is older than they are. */
async function markStale(
  workspaceId: string,
  { reason, workOrderId, workCenterId }: ReplanCause,
): Promise<void> {
  const orders = workOrderTable;
  const plans = scheduleOrderTable;
  await db.execute(sql`
    insert into ${plans} ("work_order_id", "workspace_id", "stale_at", "stale_reason")
    select ${orders.id}, ${orders.workspaceId}, clock_timestamp(), ${reason}
    from ${orders}
    where ${and(
      eq(orders.workspaceId, workspaceId),
      workOrderId ? eq(orders.id, workOrderId) : undefined,
      workCenterId
        ? sql`exists (select 1 from ${scheduleOperationTable} where ${scheduleOperationTable.workOrderId} = ${orders.id} and ${scheduleOperationTable.workCenterId} = ${workCenterId})`
        : undefined,
      or(
        inArray(orders.status, [...PLANNED_STATUSES]),
        // One that just left the plan still has its place there.
        workOrderId
          ? sql`exists (select 1 from ${plans} where ${plans.workOrderId} = ${orders.id} and ${plans.projectedEndAt} is not null)`
          : undefined,
      ),
    )}
    order by ${orders.id}
    on conflict ("work_order_id") do update
      set "stale_at" = excluded."stale_at", "stale_reason" = excluded."stale_reason"
  `);
}

/**
 * Asks for a new plan soon; many asks become one run. Any folder may call,
 * inside a posting (then it waits for the commit) or after one. Never fails
 * the caller: the nightly run catches what is missed here.
 */
export async function requestReplan(
  context: PostingContext | null,
  workspaceId: string,
  cause: ReplanCause = { reason: "order" },
): Promise<void> {
  const ask = async () => {
    if (!(await isScheduleAppOn(workspaceId))) return;
    await markStale(workspaceId, cause);
    planSoon(workspaceId);
  };
  if (context) {
    context.afterCommit(ask);
    return;
  }
  await ask().catch((error) => {
    console.error("schedule: failed to ask for a new plan", error);
  });
}

/**
 * When each order should be finished, from the last plan. Orders without a
 * place in it aren't in the answer; nothing is while the app is off.
 */
export async function projectedFinish(
  executor: Executor,
  workspaceId: string,
  workOrderIds: readonly string[],
): Promise<Map<string, { finish: Date | null; late: boolean }>> {
  if (workOrderIds.length === 0 || !(await isScheduleAppOn(workspaceId))) {
    return new Map();
  }
  const plans = scheduleOrderTable;
  const rows = await executor
    .select({
      id: plans.workOrderId,
      finish: plans.projectedEndAt,
      lateSince: plans.lateSince,
    })
    .from(plans)
    .where(
      and(
        eq(plans.workspaceId, workspaceId),
        inArray(plans.workOrderId, [...workOrderIds]),
        or(isNotNull(plans.projectedEndAt), isNotNull(plans.lateSince)),
      ),
    );
  return new Map(
    rows.map(({ id, finish, lateSince }) => [
      id,
      { finish, late: lateSince !== null },
    ]),
  );
}
