import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionChecklistTable,
  inspectionRunTable,
  maintenanceOrderTable,
  maintenancePlanTable,
  projectTable,
  registerItemTable,
  userTable,
  workCenterTable,
  workspaceTable,
} from "../database/schema";
import { eventContext, publishEvent } from "../events";
import { notHiddenProject } from "../project/visibility";
import { withJobLease } from "../scheduler/leader-lock";
import { archivedTaskLanding } from "../task/archive";
import {
  insertTaskInTransaction,
  type PreparedTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { shiftDate, todayUtc } from "../utils/calendar-date";
import {
  resolveTimezone,
  startOfLocalDayUtc,
  todayInTimezone,
  zonedTimeToUtc,
} from "../utils/zoned-date";
import {
  insertOrderInTransaction,
  publishOrderCreated,
  workCenterOfAsset,
} from "./orders";
import {
  dueOccurrences,
  initialAnchor,
  landingOnOrAfter,
  onPlanWeekday,
  type PlanRule,
  planProblem,
  ruleChanges,
} from "./plan-schedule";
import {
  assertUsageTarget,
  type PlanUsageInput,
  planUsage,
} from "./plan-usage";
import { recordEvent, removeRecordData } from "./platform";
import {
  assertAsset,
  assertChecklist,
  assertProject,
  assertWorkCenters,
  bad,
  cleanName,
  cleanText,
} from "./refs";
import { copyPlanParts } from "./spare-parts";
import { MAX_PARTS, type PlanFrequency } from "./types";

// Preventive plans: each due occurrence becomes one maintenance order (a
// task in the plan's project, source scheduled, severity preventive, impact
// planned). Generation runs on save, on "generate now" and from the
// scheduler. Every run locks the plan row and the order table's unique
// (plan, occurrence date) index refuses a second order for an occurrence, so
// two runs (two API instances, a retry, a save during the nightly pass) can
// never create the same occurrence twice.

export type PlanRow = typeof maintenancePlanTable.$inferSelect;

export const PLAN_NOT_FOUND =
  "Maintenance plan not found, or not in a workspace you can reach";

export async function loadPlan(id: string) {
  const [row] = await db
    .select()
    .from(maintenancePlanTable)
    .where(eq(maintenancePlanTable.id, id))
    .limit(1);
  return row ?? null;
}

/** `hidden`: the reader's hidden projects, left out of the usage count shown. */
async function shapePlans(rows: readonly PlanRow[], hidden: readonly string[]) {
  const ids = (pick: (row: PlanRow) => string | null) =>
    [...new Set(rows.map(pick))].filter((id): id is string => Boolean(id));
  const [projects, workCenters, assets, checklists, people] = await Promise.all(
    [
      ids((row) => row.projectId).length === 0
        ? []
        : db
            .select({ id: projectTable.id, name: projectTable.name })
            .from(projectTable)
            .where(
              inArray(
                projectTable.id,
                ids((row) => row.projectId),
              ),
            ),
      ids((row) => row.workCenterId).length === 0
        ? []
        : db
            .select({ id: workCenterTable.id, name: workCenterTable.name })
            .from(workCenterTable)
            .where(
              inArray(
                workCenterTable.id,
                ids((row) => row.workCenterId),
              ),
            ),
      ids((row) => row.registerItemId).length === 0
        ? []
        : db
            .select({
              id: registerItemTable.id,
              name: registerItemTable.name,
              code: registerItemTable.code,
            })
            .from(registerItemTable)
            .where(
              inArray(
                registerItemTable.id,
                ids((row) => row.registerItemId),
              ),
            ),
      ids((row) => row.checklistId).length === 0
        ? []
        : db
            .select({
              id: inspectionChecklistTable.id,
              name: inspectionChecklistTable.name,
            })
            .from(inspectionChecklistTable)
            .where(
              inArray(
                inspectionChecklistTable.id,
                ids((row) => row.checklistId),
              ),
            ),
      ids((row) => row.assigneeId).length === 0
        ? []
        : db
            .select({ id: userTable.id, name: userTable.name })
            .from(userTable)
            .where(
              inArray(
                userTable.id,
                ids((row) => row.assigneeId),
              ),
            ),
    ],
  );
  const project = new Map(projects.map((row) => [row.id, row]));
  const wc = new Map(workCenters.map((row) => [row.id, row]));
  const asset = new Map(assets.map((row) => [row.id, row]));
  const checklist = new Map(checklists.map((row) => [row.id, row.name]));
  const person = new Map(people.map((row) => [row.id, row.name]));
  // Only usage plans count, one sum each.
  const usage = new Map(
    await Promise.all(
      rows.map(
        async (row) => [row.id, await planUsage(row, { hidden })] as const,
      ),
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    project: row.projectId ? (project.get(row.projectId) ?? null) : null,
    workCenter: row.workCenterId ? (wc.get(row.workCenterId) ?? null) : null,
    asset: row.registerItemId ? (asset.get(row.registerItemId) ?? null) : null,
    checklistId: row.checklistId,
    checklistName: row.checklistId
      ? (checklist.get(row.checklistId) ?? null)
      : null,
    assigneeId: row.assigneeId,
    assigneeName: row.assigneeId ? (person.get(row.assigneeId) ?? null) : null,
    frequency: row.frequency,
    interval: row.interval,
    weekdays: row.weekdays,
    skipNonWorkingDays: row.skipNonWorkingDays,
    priority: row.priority,
    estimatedMinutes: row.estimatedMinutes,
    takesOffline: row.takesOffline,
    leadDays: row.leadDays,
    parts: row.parts,
    anchorDate: row.anchorDate,
    nextDueDate: row.nextDueDate,
    usage: usage.get(row.id) ?? null,
    lastGeneratedAt: row.lastGeneratedAt,
    active: row.active,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

async function shapePlan(row: PlanRow, hidden: readonly string[]) {
  const [shaped] = await shapePlans([row], hidden);
  return shaped as NonNullable<typeof shaped>;
}

/** Plans whose project the caller can see (a plan without one stays listed). */
export async function listPlans(
  workspaceId: string,
  query: {
    active?: "true" | "false" | "all";
    workCenterId?: string;
    assetId?: string;
  },
  hidden: readonly string[],
) {
  const active = query.active ?? "all";
  const rows = await db
    .select()
    .from(maintenancePlanTable)
    .where(
      and(
        eq(maintenancePlanTable.workspaceId, workspaceId),
        active === "all"
          ? undefined
          : eq(maintenancePlanTable.active, active === "true"),
        query.workCenterId
          ? eq(maintenancePlanTable.workCenterId, query.workCenterId)
          : undefined,
        query.assetId
          ? eq(maintenancePlanTable.registerItemId, query.assetId)
          : undefined,
        notHiddenProject(maintenancePlanTable.projectId, hidden, {
          nullable: true,
        }),
      ),
    )
    .orderBy(
      asc(maintenancePlanTable.nextDueDate),
      asc(maintenancePlanTable.name),
    );
  return { items: await shapePlans(rows, hidden) };
}

export async function getPlan(row: PlanRow, hidden: readonly string[]) {
  return shapePlan(row, hidden);
}

async function workspaceCalendar(workspaceId: string) {
  const [row] = await db
    .select({
      timezone: workspaceTable.timezone,
      workingDays: workspaceTable.workingDays,
      holidays: workspaceTable.holidays,
    })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  const tz = resolveTimezone(row?.timezone);
  return {
    tz,
    calendar: {
      workingDays: row?.workingDays ?? [1, 2, 3, 4, 5],
      holidays: row?.holidays ?? [],
    },
  };
}

export type PlanInput = {
  name?: string;
  description?: string | null;
  projectId?: string;
  workCenterId?: string | null;
  assetId?: string | null;
  checklistId?: string | null;
  assigneeId?: string | null;
  frequency?: PlanFrequency;
  interval?: number;
  weekdays?: number[];
  skipNonWorkingDays?: boolean;
  priority?: string;
  estimatedMinutes?: number | null;
  takesOffline?: boolean;
  leadDays?: number;
  parts?: string | null;
  startDate?: string;
  active?: boolean;
  usage?: PlanUsageInput;
};

async function checkPlanRefs(
  workspaceId: string,
  input: PlanInput,
  projectId: string | null,
  // A form sends every field back; one it kept is not checked again, so a
  // plan of a retired work center or of someone who left can still be edited.
  current?: PlanRow,
) {
  if (input.projectId && input.projectId !== current?.projectId)
    await assertProject(workspaceId, input.projectId);
  if (input.workCenterId && input.workCenterId !== current?.workCenterId) {
    await assertWorkCenters(workspaceId, [input.workCenterId], {
      activeOnly: true,
    });
  }
  if (input.assetId) await assertAsset(workspaceId, input.assetId);
  if (
    input.checklistId &&
    (input.checklistId !== current?.checklistId ||
      projectId !== current?.projectId)
  ) {
    if (!projectId) bad("Pick the plan's project before its checklist");
    await assertChecklist(projectId, input.checklistId);
  }
  if (input.assigneeId && input.assigneeId !== current?.assigneeId) {
    const allowed = await filterAssignableUsers(
      [input.assigneeId],
      workspaceId,
    );
    if (!allowed.has(input.assigneeId))
      bad("That person can't be assigned here");
  }
}

export async function createPlan(
  workspaceId: string,
  userId: string,
  input: PlanInput & {
    name: string;
    projectId: string;
    frequency: PlanFrequency;
  },
  hidden: readonly string[],
) {
  await checkPlanRefs(workspaceId, input, input.projectId);
  await assertUsageTarget(input.usage, {
    workspaceId,
    workCenterId: input.workCenterId ?? null,
    registerItemId: input.assetId ?? null,
  });
  const { tz, calendar } = await workspaceCalendar(workspaceId);
  const today = todayInTimezone(tz);
  if (input.startDate && input.startDate < today) {
    bad(
      "Start today or later; a plan never creates work that is overdue already",
    );
  }
  const weekdays = [...new Set(input.weekdays ?? [])].sort();
  const rule = {
    frequency: input.frequency,
    interval: input.interval ?? 1,
    weekdays,
    skipNonWorkingDays: input.skipNonWorkingDays ?? false,
  };
  const problem = planProblem({
    takesOffline: input.takesOffline ?? false,
    estimatedMinutes: input.estimatedMinutes ?? null,
    frequency: rule.frequency,
    weekdays,
  });
  if (problem) bad(problem);
  const anchorDate = initialAnchor(rule, today, input.startDate);
  const plan: PlanRule = { ...rule, anchorDate };
  const nextDueDate = landingOnOrAfter(plan, anchorDate, calendar);
  const [row] = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(maintenancePlanTable)
      .values({
        workspaceId,
        name: cleanName(input.name),
        description: cleanText(input.description),
        projectId: input.projectId,
        workCenterId: input.workCenterId ?? null,
        registerItemId: input.assetId ?? null,
        checklistId: input.checklistId ?? null,
        assigneeId: input.assigneeId ?? null,
        ...rule,
        priority: input.priority ?? "medium",
        estimatedMinutes: input.estimatedMinutes ?? null,
        takesOffline: input.takesOffline ?? false,
        leadDays: input.leadDays ?? 0,
        parts: cleanText(input.parts, MAX_PARTS),
        anchorDate,
        nextDueDate,
        usageMeter: input.usage?.meter ?? null,
        usageEvery: input.usage?.every ?? null,
        usageSince: input.usage ? new Date() : null,
        createdBy: userId,
      })
      .returning();
    const created = inserted[0];
    if (created) {
      await recordEvent(tx, {
        workspaceId,
        recordType: "maintenance_plan",
        recordId: created.id,
        action: "created",
        actorId: userId,
        changes: {
          name: created.name,
          frequency: created.frequency,
          nextDueDate,
        },
      });
    }
    return inserted;
  });
  if (!row) throw new Error("plan insert returned nothing");
  await publishEvent("maintenance.plan_changed", {
    workspaceId,
    planId: row.id,
    userId,
  });
  // Saving runs the generator once (a lead time may make the first one due).
  await generatePlan(row.id, { actorId: userId });
  return shapePlan((await loadPlan(row.id)) ?? row, hidden);
}

export async function updatePlan(
  current: PlanRow,
  userId: string,
  input: PlanInput,
  hidden: readonly string[],
) {
  const projectId = input.projectId ?? current.projectId;
  await checkPlanRefs(current.workspaceId, input, projectId, current);
  if (
    input.projectId &&
    input.projectId !== current.projectId &&
    current.checklistId &&
    input.checklistId === undefined
  ) {
    bad("Pick a checklist of the new project, or none");
  }
  const { tz, calendar } = await workspaceCalendar(current.workspaceId);
  const today = todayInTimezone(tz);
  if (
    input.startDate &&
    input.startDate !== current.anchorDate &&
    input.startDate < today
  ) {
    bad(
      "Start today or later; a plan never creates work that is overdue already",
    );
  }
  const weekdays =
    input.weekdays !== undefined
      ? [...new Set(input.weekdays)].sort()
      : current.weekdays;
  const merged = {
    frequency: input.frequency ?? current.frequency,
    interval: input.interval ?? current.interval,
    weekdays,
    skipNonWorkingDays: input.skipNonWorkingDays ?? current.skipNonWorkingDays,
    takesOffline: input.takesOffline ?? current.takesOffline,
    estimatedMinutes:
      input.estimatedMinutes !== undefined
        ? input.estimatedMinutes
        : current.estimatedMinutes,
  };
  const problem = planProblem(merged);
  if (problem) bad(problem);
  const usage =
    input.usage !== undefined
      ? input.usage
      : current.usageMeter && current.usageEvery
        ? { meter: current.usageMeter, every: current.usageEvery }
        : null;
  await assertUsageTarget(usage, {
    workspaceId: current.workspaceId,
    workCenterId:
      input.workCenterId !== undefined
        ? input.workCenterId
        : current.workCenterId,
    registerItemId:
      input.assetId !== undefined ? input.assetId : current.registerItemId,
  });

  const set: Partial<typeof maintenancePlanTable.$inferInsert> = {};
  if (input.name !== undefined) set.name = cleanName(input.name);
  if (input.description !== undefined)
    set.description = cleanText(input.description);
  if (input.projectId !== undefined) set.projectId = input.projectId;
  if (input.workCenterId !== undefined) set.workCenterId = input.workCenterId;
  if (input.assetId !== undefined) set.registerItemId = input.assetId;
  if (input.checklistId !== undefined) set.checklistId = input.checklistId;
  if (input.assigneeId !== undefined) set.assigneeId = input.assigneeId;
  if (input.priority !== undefined) set.priority = input.priority;
  if (input.estimatedMinutes !== undefined)
    set.estimatedMinutes = input.estimatedMinutes;
  if (input.takesOffline !== undefined) set.takesOffline = input.takesOffline;
  if (input.leadDays !== undefined) set.leadDays = input.leadDays;
  if (input.parts !== undefined) set.parts = cleanText(input.parts, MAX_PARTS);
  if (input.active !== undefined) set.active = input.active;
  // A new meter or step counts from now; the same one keeps its count.
  if (
    input.usage !== undefined &&
    (input.usage?.meter ?? null) !== current.usageMeter
  ) {
    set.usageMeter = input.usage?.meter ?? null;
    set.usageEvery = input.usage?.every ?? null;
    set.usageSince = input.usage ? new Date() : null;
  } else if (input.usage && input.usage.every !== current.usageEvery) {
    set.usageEvery = input.usage.every;
  }
  // Another machine counts from now as well.
  const moved =
    (input.workCenterId !== undefined &&
      input.workCenterId !== current.workCenterId) ||
    (input.assetId !== undefined && input.assetId !== current.registerItemId);
  if (moved && usage && set.usageSince === undefined) {
    set.usageSince = new Date();
  }

  // A form sends the whole rule with every save: only a real difference may
  // move the next due date, or editing the notes would skip an occurrence.
  const changed = ruleChanges(current, merged, input.startDate);
  const ruleChanged = changed.length > 0;
  const reactivated = input.active === true && !current.active;

  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(maintenancePlanTable)
      .where(eq(maintenancePlanTable.id, current.id))
      .for("update");
    if (!locked) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
    if (ruleChanged || reactivated) {
      // Never back over an occurrence already created, never before today.
      const [last] = await tx
        .select({
          day: sql<string | null>`max(${maintenanceOrderTable.occurrenceDate})`,
        })
        .from(maintenanceOrderTable)
        .where(eq(maintenanceOrderTable.planId, current.id));
      const anchorDate =
        (input.startDate && onPlanWeekday(merged, input.startDate)) ??
        (changed.includes("frequency")
          ? initialAnchor(merged, today)
          : locked.anchorDate);
      const rule: PlanRule = { ...merged, anchorDate };
      const floor =
        last?.day && last.day >= today ? shiftDate(last.day, 1) : today;
      set.frequency = merged.frequency;
      set.interval = merged.interval;
      set.weekdays = merged.weekdays;
      set.skipNonWorkingDays = merged.skipNonWorkingDays;
      set.anchorDate = anchorDate;
      set.nextDueDate = landingOnOrAfter(
        rule,
        floor > anchorDate ? floor : anchorDate,
        calendar,
      );
    }
    if (Object.keys(set).length > 0) {
      await tx
        .update(maintenancePlanTable)
        .set(set)
        .where(eq(maintenancePlanTable.id, current.id));
    }
    await recordEvent(tx, {
      workspaceId: current.workspaceId,
      recordType: "maintenance_plan",
      recordId: current.id,
      action:
        input.active === undefined
          ? "updated"
          : input.active
            ? "activated"
            : "deactivated",
      actorId: userId,
      changes: set,
    });
  });
  await publishEvent("maintenance.plan_changed", {
    workspaceId: current.workspaceId,
    planId: current.id,
    userId,
  });
  await generatePlan(current.id, { actorId: userId });
  const fresh = await loadPlan(current.id);
  if (!fresh) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
  return shapePlan(fresh, hidden);
}

/** Deletes the plan; its orders stay (their plan link clears). */
export async function deletePlan(current: PlanRow, userId: string) {
  await db.transaction(async (tx) => {
    await tx
      .delete(maintenancePlanTable)
      .where(eq(maintenancePlanTable.id, current.id));
    // Its links, history, favourites and recent visits go with it; only the
    // "deleted" entry below stays.
    await removeRecordData(tx, {
      workspaceId: current.workspaceId,
      recordType: "maintenance_plan",
      recordId: current.id,
    });
    await recordEvent(tx, {
      workspaceId: current.workspaceId,
      recordType: "maintenance_plan",
      recordId: current.id,
      action: "deleted",
      actorId: userId,
      changes: { name: current.name },
    });
  });
  await publishEvent("maintenance.plan_changed", {
    workspaceId: current.workspaceId,
    planId: current.id,
    userId,
  });
  return { id: current.id };
}

// --- generation -------------------------------------------------------------

/** Local noon of `day`: the planned start of a generated order. */
function localNoon(day: string, tz: string) {
  const [year, month, date] = day.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return zonedTimeToUtc(
    { year, month, day: date, hour: 12, minute: 0, second: 0 },
    tz,
  );
}

type Created = {
  task: Awaited<ReturnType<typeof insertTaskInTransaction>>;
  prepared: PreparedTaskCreate;
  order: Awaited<ReturnType<typeof insertOrderInTransaction>>;
  projectId: string;
};

/**
 * Creates every due occurrence of one plan (at most MAX_CATCH_UP_PER_RUN per
 * call; the next run goes on) and moves its next due date past them, in one
 * transaction under the plan's row lock. Inactive plans, plans without a
 * live project and archived projects create nothing.
 */
export async function generatePlan(
  planId: string,
  {
    actorId = null,
    now = new Date(),
  }: { actorId?: string | null; now?: Date } = {},
): Promise<{ created: number; nextDueDate: string | null }> {
  const outcome = await db.transaction(async (tx) => {
    const [plan] = await tx
      .select()
      .from(maintenancePlanTable)
      .where(eq(maintenancePlanTable.id, planId))
      .for("update");
    if (!plan) return null;
    if (!plan.active || !plan.projectId || !plan.nextDueDate) {
      return {
        created: [] as Created[],
        nextDueDate: plan?.nextDueDate ?? null,
      };
    }
    const [project] = await tx
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.id, plan.projectId),
          isNull(projectTable.deletedAt),
          isNull(projectTable.archivedAt),
        ),
      )
      .limit(1);
    if (!project)
      return { created: [] as Created[], nextDueDate: plan.nextDueDate };

    const { tz, calendar } = await workspaceCalendar(plan.workspaceId);
    const today = todayInTimezone(tz, now);
    const due = dueOccurrences(plan, today, calendar);
    // Used up before its day: an order for today, next to the calendar's.
    // The machine's real wear: every project's pieces count here.
    const used = await planUsage(plan, { executor: tx, now });
    if (used?.due && !due.days.includes(today)) due.days.push(today);
    if (due.days.length === 0) {
      return { created: [] as Created[], nextDueDate: plan.nextDueDate };
    }
    const assignees = plan.assigneeId
      ? await filterAssignableUsers([plan.assigneeId], plan.workspaceId, tx)
      : new Set<string>();
    const [checklist] = plan.checklistId
      ? await tx
          .select({ id: inspectionChecklistTable.id })
          .from(inspectionChecklistTable)
          .where(
            and(
              eq(inspectionChecklistTable.id, plan.checklistId),
              eq(inspectionChecklistTable.projectId, plan.projectId),
              isNull(inspectionChecklistTable.archivedAt),
            ),
          )
          .limit(1)
      : [];
    const created: Created[] = [];
    for (const day of due.days) {
      // The unique index is the real guard; this read keeps a run that
      // follows a partial earlier one from failing on it.
      const [exists] = await tx
        .select({ id: maintenanceOrderTable.id })
        .from(maintenanceOrderTable)
        .where(
          and(
            eq(maintenanceOrderTable.planId, plan.id),
            eq(maintenanceOrderTable.occurrenceDate, day),
          ),
        )
        .limit(1);
      if (exists) continue;
      const landing = await archivedTaskLanding(tx, plan.projectId, "entry");
      const plannedStart = localNoon(day, tz);
      const prepared: PreparedTaskCreate = {
        projectId: plan.projectId,
        currentUserId: "",
        title: plan.name,
        description: [
          plan.description,
          plan.parts ? `Parts: ${plan.parts}` : null,
        ]
          .filter(Boolean)
          .join("\n\n"),
        status: landing.status,
        column: landing.columnId
          ? { id: landing.columnId, group: landing.group }
          : undefined,
        archived: false,
        priority: plan.priority,
        startDate: null,
        dueDate: startOfLocalDayUtc(day, tz),
        assigneeIds:
          plan.assigneeId && assignees.has(plan.assigneeId)
            ? [plan.assigneeId]
            : [],
        assigneeName: undefined,
        customFields: [],
        estimatePointId: null,
        isMilestone: false,
      };
      const task = await insertTaskInTransaction(tx, prepared);
      const order = await insertOrderInTransaction(tx, {
        workspaceId: plan.workspaceId,
        projectId: plan.projectId,
        taskId: task.id,
        userId: actorId,
        source: "scheduled",
        severity: "preventive",
        impact: "planned",
        takesOffline: plan.takesOffline,
        workCenterId:
          plan.workCenterId ??
          (plan.registerItemId
            ? await workCenterOfAsset(plan.workspaceId, plan.registerItemId)
            : null),
        extraWorkCenterIds: [],
        assetId: plan.registerItemId,
        plannedStart,
        plannedEnd: plan.estimatedMinutes
          ? new Date(plannedStart.getTime() + plan.estimatedMinutes * 60_000)
          : null,
        suspectedFailureModeId: null,
        planId: plan.id,
        occurrenceDate: day,
      });
      await copyPlanParts(tx, {
        workspaceId: plan.workspaceId,
        planId: plan.id,
        orderId: order.id,
        userId: actorId,
      });
      if (checklist) {
        await tx.insert(inspectionRunTable).values({
          workspaceId: plan.workspaceId,
          projectId: plan.projectId,
          taskId: task.id,
          checklistId: checklist.id,
          assetId: plan.registerItemId,
          createdBy: actorId,
        });
      }
      created.push({ task, prepared, order, projectId: plan.projectId });
    }
    await tx
      .update(maintenancePlanTable)
      .set({
        nextDueDate: due.nextDueDate,
        lastGeneratedAt: now,
        // Any order of the plan, or one there already today, starts the
        // count again.
        ...(used && (created.length > 0 || used.due)
          ? { usageSince: now }
          : {}),
      })
      .where(eq(maintenancePlanTable.id, plan.id));
    return { created, nextDueDate: due.nextDueDate };
  });
  if (!outcome) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
  // Outside the request's context: the person who saved the plan did not
  // create these tasks by hand, so their own board gets the hint too.
  await eventContext.exit(async () => {
    for (const { task, prepared, order, projectId } of outcome.created) {
      await publishTaskCreated(task, prepared, { source: "maintenance_plan" });
      await publishOrderCreated(order, projectId, actorId);
    }
  });
  return { created: outcome.created.length, nextDueDate: outcome.nextDueDate };
}

export const MAINTENANCE_PLAN_LEASE = "maintenance-plans";
const LEASE_MS = 10 * 60 * 1000;
const PLANS_PER_TICK = 500;
const BUDGET_MS = 4 * 60 * 1000;

/**
 * The scheduler entry: plans that may be due (no zone is more than a day
 * ahead of UTC, and lead days pull the day in), one bounded pass on one API
 * instance at a time. Each plan re-checks under its own row lock.
 */
export async function runMaintenancePlans(now = new Date()) {
  return withJobLease(
    MAINTENANCE_PLAN_LEASE,
    async () => {
      const startedAt = Date.now();
      const outcome = { degraded: false, created: 0 };
      const rows = await db
        .select({ id: maintenancePlanTable.id })
        .from(maintenancePlanTable)
        .where(
          and(
            eq(maintenancePlanTable.active, true),
            or(
              lte(
                maintenancePlanTable.nextDueDate,
                sql`(${shiftDate(todayUtc(now), 1)}::date + ${maintenancePlanTable.leadDays})`,
              ),
              // Usage plans are counted on every pass.
              isNotNull(maintenancePlanTable.usageMeter),
            ),
          ),
        )
        .orderBy(
          asc(maintenancePlanTable.nextDueDate),
          asc(maintenancePlanTable.id),
        )
        .limit(PLANS_PER_TICK);
      for (const row of rows) {
        if (Date.now() - startedAt >= BUDGET_MS) break;
        try {
          outcome.created += (await generatePlan(row.id, { now })).created;
        } catch (error) {
          // Ids only: plan names never reach the logs.
          console.error(`maintenance plans: plan ${row.id} failed`, error);
          outcome.degraded = true;
        }
      }
      return outcome;
    },
    () => ({ degraded: false, created: 0 }),
    LEASE_MS,
  );
}
