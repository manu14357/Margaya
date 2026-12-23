import { and, eq, gt, gte, inArray, isNull, or, sql } from "drizzle-orm";
import db from "../database";
import {
  machineStateLogTable,
  type maintenancePlanTable,
  projectTable,
  taskTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import { workCenterOfAsset } from "./orders";
import { bad } from "./refs";

// Usage-based plans: next to its calendar, a plan can make an order once the
// machine of its work center ran a number of hours (from machine signals) or
// made a number of pieces (good and scrapped reports at that work center)
// since the last order. Whichever comes first makes the order, and every
// order of the plan starts the count again.

export const USAGE_METERS = ["run_hours", "pieces"] as const;
export type UsageMeter = (typeof USAGE_METERS)[number];
export const MAX_USAGE_EVERY = 1_000_000;

export type PlanUsageInput = { meter: UsageMeter; every: number } | null;

type Executor = Pick<typeof db, "select">;

type UsagePlan = Pick<
  typeof maintenancePlanTable.$inferSelect,
  | "workspaceId"
  | "workCenterId"
  | "registerItemId"
  | "usageMeter"
  | "usageEvery"
  | "usageSince"
>;

/** The work center whose machine a plan counts: its own, else its asset's. */
export async function usageWorkCenter(
  plan: Pick<UsagePlan, "workspaceId" | "workCenterId" | "registerItemId">,
) {
  if (plan.workCenterId) return plan.workCenterId;
  return plan.registerItemId
    ? workCenterOfAsset(plan.workspaceId, plan.registerItemId)
    : null;
}

/** 400 when a plan counts usage but has no work center to count it at. */
export async function assertUsageTarget(
  usage: PlanUsageInput | undefined,
  plan: Pick<UsagePlan, "workspaceId" | "workCenterId" | "registerItemId">,
) {
  if (!usage) return;
  if (!(await usageWorkCenter(plan))) {
    bad("Counting usage needs the plan's work center, or an asset on one");
  }
}

/** Hours the machine ran, or pieces made, at the work center since `since`. */
export async function usageSince(
  executor: Executor,
  input: {
    workspaceId: string;
    workCenterId: string;
    meter: UsageMeter;
    since: Date;
    now: Date;
    /**
     * Projects whose pieces stay out, for a reader who can't see them. Run
     * hours belong to the machine, not to a project.
     */
    hidden?: readonly string[];
  },
): Promise<number> {
  const { workspaceId, workCenterId, meter, since, now, hidden } = input;
  if (meter === "run_hours") {
    const log = machineStateLogTable;
    // The part of each running span inside [since, now].
    const [row] = await executor
      .select({
        seconds: sql<string>`coalesce(sum(extract(epoch from (least(coalesce(${log.endedAt}, ${now}), ${now}) - greatest(${log.startedAt}, ${since})))), 0)`,
      })
      .from(log)
      .where(
        and(
          eq(log.workspaceId, workspaceId),
          eq(log.workCenterId, workCenterId),
          eq(log.state, "running"),
          or(isNull(log.endedAt), gt(log.endedAt, since)),
          sql`${log.startedAt} < ${now}`,
        ),
      );
    return Math.max(0, Number(row?.seconds ?? 0)) / 3600;
  }
  const quantity = workOrderQuantityTable;
  // Corrections are rows of the opposite sign, so the sum nets them out.
  const [row] = await executor
    .select({ pieces: sql<string>`coalesce(sum(${quantity.quantity}), 0)` })
    .from(quantity)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, quantity.operationId),
    )
    .innerJoin(workOrderTable, eq(workOrderTable.id, quantity.workOrderId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(quantity.workspaceId, workspaceId),
        eq(workOrderOperationTable.workCenterId, workCenterId),
        inArray(quantity.kind, ["good", "scrap"]),
        gte(quantity.recordedAt, since),
        hidden
          ? and(
              isNull(taskTable.deletedAt),
              isNull(projectTable.deletedAt),
              notHiddenProject(taskTable.projectId, hidden),
            )
          : undefined,
      ),
    );
  return Math.max(0, Number(row?.pieces ?? 0));
}

/**
 * How far a plan's count is, or null for a calendar-only plan. With `hidden`
 * (a reader's view) pieces of those projects stay out; without it (the
 * generator) every piece counts.
 */
export async function planUsage(
  plan: UsagePlan,
  {
    executor = db,
    now = new Date(),
    hidden,
  }: { executor?: Executor; now?: Date; hidden?: readonly string[] } = {},
) {
  if (!plan.usageMeter || !plan.usageEvery || !plan.usageSince) return null;
  const workCenterId = await usageWorkCenter(plan);
  const used = workCenterId
    ? await usageSince(executor, {
        workspaceId: plan.workspaceId,
        workCenterId,
        meter: plan.usageMeter,
        since: plan.usageSince,
        now,
        hidden,
      })
    : 0;
  return {
    meter: plan.usageMeter,
    every: plan.usageEvery,
    since: plan.usageSince,
    used: Math.round(used * 10) / 10,
    due: used >= plan.usageEvery,
  };
}
