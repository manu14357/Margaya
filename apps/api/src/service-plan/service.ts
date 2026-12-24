import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  serviceJobTable,
  servicePlanTable,
  serviceUnitTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import {
  publishServiceChange,
  publishServiceEvent,
  recordEvent,
} from "../service/platform";
import {
  SERVICE_EVENTS,
  SERVICE_JOB_RECORD_TYPE,
  SERVICE_PLAN_RECORD_TYPE,
  SERVICE_UNIT_RECORD_TYPE,
} from "../service/types";
import { shiftMonths } from "../service-contract/billing-math";
import {
  createServiceJob,
  newJobProject,
  prepareJobTask,
} from "../service-job/service";
import { isOpenJob } from "../service-job/status";
import {
  loadServiceUnit,
  type ServiceUnitRow,
  unitLabel,
} from "../service-unit/service";
import { shiftDate } from "../utils/calendar-date";
import { type Transaction, withSafePosting } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";

// Planned service on customer units: every N months, every N running hours,
// or whichever comes first. A plan makes a service job when it is due, one
// at a time: the next waits until the last one is finished.

export type PlanRow = typeof servicePlanTable.$inferSelect;

export const PLAN_NOT_FOUND = "Service plan not found";

export async function loadPlan(
  executor: Executor,
  workspaceId: string,
  planId: string,
): Promise<PlanRow> {
  const [row] = await executor
    .select()
    .from(servicePlanTable)
    .where(
      and(
        eq(servicePlanTable.workspaceId, workspaceId),
        eq(servicePlanTable.id, planId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
  return row;
}

function lockPlan(tx: Transaction, workspaceId: string, planId: string) {
  return tx
    .select()
    .from(servicePlanTable)
    .where(
      and(
        eq(servicePlanTable.workspaceId, workspaceId),
        eq(servicePlanTable.id, planId),
      ),
    )
    .for("update")
    .then((rows) => rows[0]);
}

/** Why a plan is due today, or null when it is not. */
export function dueReason(
  plan: Pick<
    PlanRow,
    | "active"
    | "everyMonths"
    | "everyHours"
    | "leadDays"
    | "nextDueOn"
    | "lastServiceHours"
  >,
  unit: Pick<ServiceUnitRow, "meterHours">,
  today: string,
): "months" | "hours" | null {
  if (!plan.active) return null;
  if (
    plan.everyMonths &&
    plan.nextDueOn &&
    shiftDate(plan.nextDueOn, -plan.leadDays) <= today
  ) {
    return "months";
  }
  if (plan.everyHours && unit.meterHours !== null) {
    const since = plan.lastServiceHours ?? "0";
    const run = roundDecimal(
      String(Number(unit.meterHours) - Number(since)),
      1,
    );
    if (compareDecimal(run, String(plan.everyHours)) >= 0) return "hours";
  }
  return null;
}

/**
 * The next due day after a job for `day`: `everyMonths` on. With `dueDay`, on
 * that day of the month again: 28 February is followed by 31 March when the
 * plan is wanted on the 31st.
 */
export function nextDueAfter(
  plan: Pick<PlanRow, "everyMonths"> & { dueDay?: number | null },
  day: string,
): string | null {
  return plan.everyMonths
    ? shiftMonths(day, plan.everyMonths, plan.dueDay ?? undefined)
    : null;
}

/** The day of the month of a date, 1 to 31. */
export const dayOfMonth = (day: string) => Number(day.slice(8, 10));

async function openJobOf(executor: Executor, plan: PlanRow) {
  if (!plan.lastJobId) return null;
  const [job] = await executor
    .select({
      id: serviceJobTable.id,
      number: serviceJobTable.number,
      status: serviceJobTable.status,
    })
    .from(serviceJobTable)
    .where(eq(serviceJobTable.id, plan.lastJobId))
    .limit(1);
  return job && isOpenJob(job.status) ? job : null;
}

export type PlanRun =
  | { made: true; jobId: string; number: string }
  | {
      made: false;
      reason: "not_due" | "job_open" | "unit_retired" | "inactive";
    };

/**
 * Makes the plan's job now. `force` (the "Create job now" button) makes it
 * whether due or not; the scheduler only when it is due. Never a second
 * open job from one plan.
 */
export async function runPlan(input: {
  workspaceId: string;
  planId: string;
  /** Null: the scheduler, which acts as whoever last saved the plan. */
  userId: string | null;
  force: boolean;
  idempotencyKey?: string | null;
}): Promise<PlanRun> {
  const { workspaceId, planId } = input;
  const before = await loadPlan(db, workspaceId, planId);
  const actor = input.userId ?? before.updatedBy ?? before.createdBy;
  if (!actor) return { made: false, reason: "inactive" };
  if (!input.force) {
    // A cheap look first: most plans are not due.
    const unit = await loadServiceUnit(db, workspaceId, before.unitId);
    const today = await workspaceToday(workspaceId);
    if (!dueReason(before, unit, today))
      return { made: false, reason: "not_due" };
    if (await openJobOf(db, before)) return { made: false, reason: "job_open" };
  }
  // The task is prepared before the transaction, like a job made by hand.
  const projectId = await newJobProject(
    db,
    workspaceId,
    before.projectId ?? undefined,
  );
  const prepared = await prepareJobTask(db, { projectId, userId: actor });
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId: actor,
      scope: "service.plan_run",
      recordType: SERVICE_PLAN_RECORD_TYPE,
      recordId: planId,
      idempotencyKey: input.idempotencyKey,
      lock: (tx) => lockPlan(tx, workspaceId, planId),
      notFoundMessage: PLAN_NOT_FOUND,
    },
    async (plan, context): Promise<PlanRun> => {
      const { tx, afterCommit } = context;
      const unit = await loadServiceUnit(tx, workspaceId, plan.unitId);
      const today = await workspaceToday(workspaceId, tx);
      const open = await openJobOf(tx, plan);
      if (open) {
        if (input.force) {
          throw new HTTPException(409, {
            message: `Job ${open.number} from this plan is still open. Finish it first.`,
          });
        }
        return { made: false, reason: "job_open" };
      }
      if (unit.status === "retired") {
        if (input.force) {
          throw new HTTPException(422, {
            message: "The unit is retired",
          });
        }
        return { made: false, reason: "unit_retired" };
      }
      const reason = dueReason(plan, unit, today);
      if (!input.force && !plan.active)
        return { made: false, reason: "inactive" };
      if (!input.force && !reason) return { made: false, reason: "not_due" };
      const dueDate =
        reason === "months" && plan.nextDueOn && plan.nextDueOn >= today
          ? plan.nextDueOn
          : today;
      // A plan that is late starts its months again from today, and from then
      // on it is wanted on today's day.
      const early = plan.nextDueOn !== null && plan.nextDueOn >= today;
      const job = await createServiceJob(context, {
        workspaceId,
        userId: actor,
        title: plan.name,
        description: plan.instructions,
        customerId: unit.customerId,
        customerSiteId: unit.customerSiteId,
        unitId: unit.id,
        projectId,
        dueDate,
        prepared,
        // A plan keeps its promise to a customer who is on hold for money;
        // the job page shows the hold.
        acknowledgedWarnings: ["customer_on_hold"],
      });
      await tx
        .update(servicePlanTable)
        .set({
          lastJobId: job.id,
          lastServiceHours: unit.meterHours ?? plan.lastServiceHours,
          ...(plan.everyMonths
            ? early
              ? { nextDueOn: nextDueAfter(plan, plan.nextDueOn ?? today) }
              : {
                  nextDueOn: nextDueAfter(
                    { everyMonths: plan.everyMonths },
                    today,
                  ),
                  dueDay: dayOfMonth(today),
                }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(servicePlanTable.id, plan.id));
      await recordEvent(tx, {
        workspaceId,
        recordType: SERVICE_UNIT_RECORD_TYPE,
        recordId: unit.id,
        action: "plan_job_created",
        actorId: input.userId,
        changes: { plan: plan.name, job: job.number },
      });
      afterCommit(() => {
        publishServiceEvent(SERVICE_EVENTS.planJobCreated, {
          workspaceId,
          projectId,
          taskId: job.taskId,
          userId: input.userId,
          record: {
            type: SERVICE_JOB_RECORD_TYPE,
            id: job.id,
            number: job.number,
            status: "open",
          },
          customer: null,
          changes: {
            plan: { old: null, new: plan.name },
            unit: { old: null, new: unitLabel(unit) },
          },
        });
        publishServiceChange({
          workspaceId,
          recordType: SERVICE_PLAN_RECORD_TYPE,
          recordId: plan.id,
        });
      });
      return { made: true, jobId: job.id, number: job.number };
    },
  );
  return result;
}

/**
 * Plans that may be due somewhere: by day, or by hours on units with a
 * reading. Each is checked again under its own lock.
 */
export async function plansToCheck(today: string, limit = 200) {
  return db
    .select({
      id: servicePlanTable.id,
      workspaceId: servicePlanTable.workspaceId,
    })
    .from(servicePlanTable)
    .innerJoin(
      serviceUnitTable,
      eq(serviceUnitTable.id, servicePlanTable.unitId),
    )
    .leftJoin(
      serviceJobTable,
      eq(serviceJobTable.id, servicePlanTable.lastJobId),
    )
    .where(
      and(
        eq(servicePlanTable.active, true),
        or(
          isNull(serviceJobTable.id),
          inArray(serviceJobTable.status, ["completed", "cancelled"]),
        ),
        // A day of slack for time zones: the exact test runs under the lock.
        or(
          sql`${servicePlanTable.nextDueOn} - ${servicePlanTable.leadDays} <= ${shiftDate(today, 1)}::date`,
          sql`${serviceUnitTable.meterHours} - coalesce(${servicePlanTable.lastServiceHours}, 0) >= ${servicePlanTable.everyHours}`,
        ),
      ),
    )
    .orderBy(asc(servicePlanTable.nextDueOn))
    .limit(limit);
}

/** Plans of one unit, for checking after a new meter reading. */
export async function plansOfUnit(executor: Executor, unitId: string) {
  return executor
    .select({ id: servicePlanTable.id, projectId: servicePlanTable.projectId })
    .from(servicePlanTable)
    .where(
      and(
        eq(servicePlanTable.unitId, unitId),
        eq(servicePlanTable.active, true),
      ),
    );
}
