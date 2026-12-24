import { compareDecimal, roundDecimal } from "@margaya/apps";
import {
  and,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  or,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  customerTable,
  projectTable,
  serviceJobTable,
  servicePlanTable,
  serviceUnitTable,
  taskTable,
} from "../database/schema";
import { escapeLikePattern as escapeLike } from "../search/like-pattern";
import { publishServiceChange, recordEvent } from "../service/platform";
import {
  SERVICE_PLAN_RECORD_TYPE,
  SERVICE_UNIT_RECORD_TYPE,
} from "../service/types";
import { loadServiceUnit } from "../service-unit/service";
import type { Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  dayOfMonth,
  dueReason,
  loadPlan,
  nextDueAfter,
  type PlanRow,
  plansOfUnit,
  runPlan,
} from "./service";

// Writing and listing plans. History goes on the unit; hints name the plan.
// No prices anywhere.

type Call = { workspaceId: string; userId: string };

type PlanFields = {
  name?: string;
  instructions?: string | null;
  projectId?: string | null;
  everyMonths?: number | null;
  everyHours?: number | null;
  leadDays?: number;
  nextDueOn?: string | null;
  active?: boolean;
};

async function checkProject(
  workspaceId: string,
  projectId: string | null | undefined,
) {
  if (!projectId) return;
  const [project] = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, projectId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  if (!project) throw new HTTPException(404, { message: "Project not found" });
}

function hint(workspaceId: string, planId: string) {
  return publishServiceChange({
    workspaceId,
    recordType: SERVICE_PLAN_RECORD_TYPE,
    recordId: planId,
  });
}

function unitHistory(
  tx: Transaction,
  call: Call,
  unitId: string,
  action: string,
  changes: Record<string, unknown>,
) {
  return recordEvent(tx, {
    workspaceId: call.workspaceId,
    recordType: SERVICE_UNIT_RECORD_TYPE,
    recordId: unitId,
    action,
    actorId: call.userId,
    changes,
  });
}

export async function createPlan(
  call: Call,
  input: PlanFields & { unitId: string; name: string },
): Promise<string> {
  const { workspaceId } = call;
  const unit = await loadServiceUnit(db, workspaceId, input.unitId);
  await checkProject(workspaceId, input.projectId);
  const everyMonths = input.everyMonths ?? null;
  const everyHours = input.everyHours ?? null;
  if (!everyMonths && !everyHours) {
    throw new HTTPException(400, {
      message: "everyMonths: set every how many months, hours, or both",
    });
  }
  const today = await workspaceToday(workspaceId);
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(servicePlanTable)
      .values({
        workspaceId,
        unitId: unit.id,
        name: input.name,
        instructions: input.instructions ?? null,
        projectId: input.projectId ?? null,
        everyMonths,
        everyHours,
        leadDays: input.leadDays ?? 14,
        nextDueOn: everyMonths
          ? (input.nextDueOn ?? nextDueAfter({ everyMonths }, today))
          : null,
        dueDay: everyMonths ? dayOfMonth(input.nextDueOn ?? today) : null,
        // Counting starts at the reading of today.
        lastServiceHours: everyHours ? unit.meterHours : null,
        active: input.active ?? true,
        createdBy: call.userId,
        updatedBy: call.userId,
      })
      .returning({ id: servicePlanTable.id });
    if (!row) throw new Error("The plan was not written");
    await unitHistory(tx, call, unit.id, "plan_created", { plan: input.name });
    return row.id;
  });
  void hint(workspaceId, id);
  return id;
}

export async function updatePlan(
  call: Call,
  planId: string,
  input: PlanFields,
): Promise<void> {
  const { workspaceId } = call;
  const plan = await loadPlan(db, workspaceId, planId);
  await checkProject(workspaceId, input.projectId);
  const everyMonths =
    input.everyMonths === undefined ? plan.everyMonths : input.everyMonths;
  const everyHours =
    input.everyHours === undefined ? plan.everyHours : input.everyHours;
  if (!everyMonths && !everyHours) {
    throw new HTTPException(400, {
      message: "everyMonths: set every how many months, hours, or both",
    });
  }
  const unit = await loadServiceUnit(db, workspaceId, plan.unitId);
  const today = await workspaceToday(workspaceId);
  const nextDueOn = !everyMonths
    ? null
    : (input.nextDueOn ??
      plan.nextDueOn ??
      nextDueAfter({ everyMonths }, today));
  const wantedDay = () => {
    if (!everyMonths || !nextDueOn) return null;
    // The date as it stands, sent again with another field, is no new wish:
    // 28 February of a plan for the 31st stays a plan for the 31st.
    if (nextDueOn === plan.nextDueOn) {
      return plan.dueDay ?? (input.nextDueOn ? dayOfMonth(nextDueOn) : null);
    }
    return dayOfMonth(input.nextDueOn ?? today);
  };
  const patch: Partial<typeof servicePlanTable.$inferInsert> = {
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.instructions === undefined
      ? {}
      : { instructions: input.instructions }),
    ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
    ...(input.leadDays === undefined ? {} : { leadDays: input.leadDays }),
    ...(input.active === undefined ? {} : { active: input.active }),
    everyMonths,
    everyHours,
    nextDueOn,
    dueDay: wantedDay(),
    lastServiceHours: !everyHours
      ? null
      : (plan.lastServiceHours ?? unit.meterHours),
    updatedBy: call.userId,
    updatedAt: new Date(),
  };
  await db.transaction(async (tx) => {
    await tx
      .update(servicePlanTable)
      .set(patch)
      .where(eq(servicePlanTable.id, plan.id));
    await unitHistory(tx, call, plan.unitId, "plan_changed", {
      plan: input.name ?? plan.name,
    });
  });
  void hint(workspaceId, plan.id);
}

export async function deletePlan(call: Call, planId: string): Promise<void> {
  const plan = await loadPlan(db, call.workspaceId, planId);
  await db.transaction(async (tx) => {
    await tx.delete(servicePlanTable).where(eq(servicePlanTable.id, plan.id));
    await unitHistory(tx, call, plan.unitId, "plan_deleted", {
      plan: plan.name,
    });
  });
  void hint(call.workspaceId, plan.id);
}

/** A new reading of the unit's running hours; plans by hours check it. */
export async function readMeter(
  call: Call,
  unitId: string,
  input: { hours: string; readOn?: string; correction?: boolean },
) {
  const { workspaceId } = call;
  const unit = await loadServiceUnit(db, workspaceId, unitId);
  const hours = roundDecimal(input.hours, 1);
  // The last reading, when the new one is below it.
  const higher =
    unit.meterHours !== null && compareDecimal(hours, unit.meterHours) < 0
      ? roundDecimal(unit.meterHours, 1)
      : null;
  if (higher !== null && !input.correction) {
    throw new HTTPException(422, {
      message: `The last reading was ${higher} hours. A new one can't be lower.`,
    });
  }
  const today = await workspaceToday(workspaceId);
  const readOn = input.readOn ?? today;
  if (readOn > today) {
    throw new HTTPException(400, {
      message: "readOn: not a day in the future",
    });
  }
  await db.transaction(async (tx) => {
    await tx
      .update(serviceUnitTable)
      .set({
        meterHours: hours,
        meterReadOn: readOn,
        updatedBy: call.userId,
        updatedAt: new Date(),
      })
      .where(eq(serviceUnitTable.id, unit.id));
    if (higher !== null) {
      // The hours to the next service count from the counter as it is now.
      await tx
        .update(servicePlanTable)
        .set({ lastServiceHours: hours })
        .where(
          and(
            eq(servicePlanTable.unitId, unit.id),
            gt(servicePlanTable.lastServiceHours, hours),
          ),
        );
    }
    await unitHistory(tx, call, unit.id, "meter_read", {
      hours,
      day: readOn,
      ...(higher !== null && { corrected: higher }),
    });
  });
  void publishServiceChange({
    workspaceId,
    recordType: SERVICE_UNIT_RECORD_TYPE,
    recordId: unit.id,
  });
  return { meterHours: hours, meterReadOn: readOn, unitId: unit.id };
}

/**
 * After a reading: the unit's plans that are due now make their jobs, as the
 * person who read the meter. A plan whose project `mayMakeJob` refuses is
 * left to the scheduler.
 */
export async function checkUnitPlans(
  call: Call,
  unitId: string,
  mayMakeJob: (projectId: string | null) => Promise<boolean>,
) {
  const jobs: { id: string; number: string }[] = [];
  for (const plan of await plansOfUnit(db, unitId)) {
    if (!(await mayMakeJob(plan.projectId))) continue;
    const run = await runPlan({
      workspaceId: call.workspaceId,
      planId: plan.id,
      userId: call.userId,
      force: false,
    });
    if (run.made) jobs.push({ id: run.jobId, number: run.number });
  }
  return jobs;
}

export async function listPlans(
  reader: { workspaceId: string; hiddenProjectIds: readonly string[] },
  filter: { unitId?: string; q?: string; limit: number; offset: number },
) {
  const { workspaceId } = reader;
  const where = and(
    eq(servicePlanTable.workspaceId, workspaceId),
    filter.unitId ? eq(servicePlanTable.unitId, filter.unitId) : undefined,
    filter.q
      ? or(
          ilike(servicePlanTable.name, `%${escapeLike(filter.q)}%`),
          ilike(serviceUnitTable.name, `%${escapeLike(filter.q)}%`),
          ilike(serviceUnitTable.serialNumber, `%${escapeLike(filter.q)}%`),
        )
      : undefined,
  );
  const base = () =>
    db
      .select({
        plan: servicePlanTable,
        unit: {
          id: serviceUnitTable.id,
          name: serviceUnitTable.name,
          serialNumber: serviceUnitTable.serialNumber,
          meterHours: serviceUnitTable.meterHours,
          meterReadOn: serviceUnitTable.meterReadOn,
        },
        customer: { id: customerTable.id, name: customerTable.name },
      })
      .from(servicePlanTable)
      .innerJoin(
        serviceUnitTable,
        eq(serviceUnitTable.id, servicePlanTable.unitId),
      )
      .innerJoin(
        customerTable,
        eq(customerTable.id, serviceUnitTable.customerId),
      );
  const [rows, [total]] = await Promise.all([
    base()
      .where(where)
      .orderBy(
        servicePlanTable.nextDueOn,
        desc(servicePlanTable.updatedAt),
        servicePlanTable.id,
      )
      .limit(filter.limit)
      .offset(filter.offset),
    db
      .select({ value: count() })
      .from(servicePlanTable)
      .innerJoin(
        serviceUnitTable,
        eq(serviceUnitTable.id, servicePlanTable.unitId),
      )
      .where(where),
  ]);
  const today = await workspaceToday(workspaceId);
  const projectIds = [
    ...new Set(
      rows.flatMap((row) => (row.plan.projectId ? [row.plan.projectId] : [])),
    ),
  ];
  const jobIds = rows.flatMap((row) =>
    row.plan.lastJobId ? [row.plan.lastJobId] : [],
  );
  const hidden = new Set(reader.hiddenProjectIds);
  const [projects, jobs] = await Promise.all([
    projectIds.length
      ? db
          .select({ id: projectTable.id, name: projectTable.name })
          .from(projectTable)
          .where(inArray(projectTable.id, projectIds))
      : [],
    jobIds.length
      ? db
          .select({
            id: serviceJobTable.id,
            number: serviceJobTable.number,
            status: serviceJobTable.status,
            projectId: taskTable.projectId,
          })
          .from(serviceJobTable)
          .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
          .where(inArray(serviceJobTable.id, jobIds))
      : [],
  ]);
  const projectOf = new Map(projects.map((project) => [project.id, project]));
  const jobOf = new Map(jobs.map((job) => [job.id, job]));
  return {
    total: total?.value ?? 0,
    plans: rows.map(({ plan, unit, customer }) =>
      planView(plan, unit, customer, {
        today,
        project:
          plan.projectId && !hidden.has(plan.projectId)
            ? (projectOf.get(plan.projectId) ?? null)
            : null,
        lastJob: (() => {
          const job = plan.lastJobId ? jobOf.get(plan.lastJobId) : undefined;
          return job && !hidden.has(job.projectId)
            ? { id: job.id, number: job.number, status: job.status }
            : null;
        })(),
      }),
    ),
  };
}

function planView(
  plan: PlanRow,
  unit: {
    id: string;
    name: string;
    serialNumber: string | null;
    meterHours: string | null;
    meterReadOn: string | null;
  },
  customer: { id: string; name: string },
  extra: {
    today: string;
    project: { id: string; name: string } | null;
    lastJob: { id: string; number: string; status: string } | null;
  },
) {
  const hoursLeft =
    plan.everyHours && unit.meterHours !== null
      ? roundDecimal(
          String(
            Number(plan.lastServiceHours ?? "0") +
              plan.everyHours -
              Number(unit.meterHours),
          ),
          1,
        )
      : null;
  return {
    id: plan.id,
    name: plan.name,
    instructions: plan.instructions,
    unit: {
      ...unit,
      meterHours:
        unit.meterHours === null ? null : roundDecimal(unit.meterHours, 1),
    },
    customer,
    project: extra.project,
    everyMonths: plan.everyMonths,
    everyHours: plan.everyHours,
    leadDays: plan.leadDays,
    nextDueOn: plan.nextDueOn,
    lastServiceHours:
      plan.lastServiceHours === null
        ? null
        : roundDecimal(plan.lastServiceHours, 1),
    hoursLeft,
    due: dueReason(plan, unit, extra.today) !== null,
    active: plan.active,
    lastJob: extra.lastJob,
    updatedAt: plan.updatedAt,
  };
}
