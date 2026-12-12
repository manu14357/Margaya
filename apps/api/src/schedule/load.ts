import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNull, max, or, sql } from "drizzle-orm";
import {
  type Calendars,
  loadCalendars,
  type WorkCenterHours,
  workCenterHours,
} from "../calendar/service";
import { addDays, localDay } from "../calendar/windows";
import {
  processWorkCenterTable,
  projectTable,
  type ScheduleDeadline,
  scheduleOperationTable,
  scheduleOrderTable,
  scheduleSettingsTable,
  skillPassTable,
  taskTable,
  timeEntryTable,
  type WorkOrderPriority,
  type WorkOrderStatus,
  workCenterTable,
  workOrderDependencyTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderTable,
  workspaceUserTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { isPeopleAppOn } from "../people/platform";
import {
  absencesBetween,
  type WorkProfile,
  workProfiles,
} from "../people/service";
import { shortBy } from "../production-floor/progress";
import { loadSkillRules } from "../skill/gate";
import type { SkillRules } from "../skill/rules";
import { type Closure, loadClosures } from "./closures";
import { group, inChunks } from "./group";
import type { MaterialGap } from "./material";
import { type Assignment, type Away, loadAssignments } from "./people-hours";
import { remainingWork } from "./remaining";
import { linkParts, loadGaps, loadMaterialLines } from "./supply";

// Everything a plan needs to know, read once for the whole workspace. The
// plan itself (compute.ts) asks the database nothing.

/** Orders the plan has a place for. A paused one gets its place back later. */
export const PLANNED_STATUSES: readonly WorkOrderStatus[] = [
  "released",
  "in_progress",
];
/** How far ahead it plans. */
export const HORIZON_DAYS = 365;
const DAY_MS = 86_400_000;

const operations = workOrderOperationTable;
const orders = workOrderTable;
const OPEN_OPERATIONS = ["waiting", "ready", "in_progress", "paused"] as const;

export type ScheduleSettings = {
  staffingRequired: boolean;
  skillsRequired: boolean;
  waitForMaterial: boolean;
  autoPlan: boolean;
};

export async function loadScheduleSettings(
  executor: Executor,
  workspaceId: string,
): Promise<ScheduleSettings> {
  const [row] = await executor
    .select({
      staffingRequired: scheduleSettingsTable.staffingRequired,
      skillsRequired: scheduleSettingsTable.skillsRequired,
      waitForMaterial: scheduleSettingsTable.waitForMaterial,
      autoPlan: scheduleSettingsTable.autoPlan,
    })
    .from(scheduleSettingsTable)
    .where(eq(scheduleSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return (
    row ?? {
      staffingRequired: false,
      skillsRequired: false,
      waitForMaterial: false,
      autoPlan: true,
    }
  );
}

export type OrderFacts = {
  id: string;
  siteId: string | null;
  itemId: string;
  parentId: string | null;
  priority: WorkOrderPriority;
  /** Pieces wanted, without the allowance for loss. */
  quantity: string;
  startDate: string | null;
  dueDate: string | null;
  createdAt: Date;
  deadline: ScheduleDeadline;
  /** When its last finished operation ended. */
  doneAt: Date | null;
};

export type OperationFacts = {
  id: string;
  orderId: string;
  position: number;
  processId: string | null;
  skillId: string | null;
  workCenterId: string | null;
  assigneeId: string | null;
  running: boolean;
  /** Null until somebody began. */
  startedAt: Date | null;
  /** Work left, in ms. */
  setup: number;
  run: number;
  /** Open operations it waits for, also of orders that make its parts. */
  dependsOn: string[];
  pinnedStart: Date | null;
  /** A target a person set. */
  needBy: Date | null;
};

export type PeopleFacts = {
  assignments: Assignment[];
  /** Null: the plan doesn't ask for skills. */
  rules: SkillRules | null;
  /** `operation|user`: let on without the skill by a supervisor. */
  passes: ReadonlySet<string>;
  ids: string[];
  profiles: Map<string, WorkProfile>;
  absences: Map<string, Away[]>;
};

export type ScheduleFacts = {
  now: number;
  horizon: number;
  settings: ScheduleSettings;
  calendars: Calendars;
  centers: Map<string, WorkCenterHours>;
  /** Work centers that take work; a switched off one has no capacity. */
  active: ReadonlySet<string>;
  closures: Map<string, Closure[]>;
  /** Where each process runs, by name. */
  byProcess: Map<string, string[]>;
  orders: OrderFacts[];
  operations: OperationFacts[];
  gaps: MaterialGap[];
  people: PeopleFacts;
};

async function loadOrders(
  executor: Executor,
  workspaceId: string,
  alsoOrderId?: string,
): Promise<OrderFacts[]> {
  return executor
    .select({
      id: orders.id,
      siteId: orders.siteId,
      itemId: orders.itemId,
      parentId: orders.parentWorkOrderId,
      priority: orders.priority,
      quantity: orders.quantity,
      startDate: orders.startDate,
      dueDate: orders.dueDate,
      createdAt: orders.createdAt,
      deadline: sql<ScheduleDeadline>`coalesce(${scheduleOrderTable.deadline}, 'soft')`,
      doneAt:
        sql<Date | null>`(select max(${operations.finishedAt}) from ${operations} where ${operations.workOrderId} = ${orders.id})`.mapWith(
          operations.finishedAt,
        ),
    })
    .from(orders)
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(scheduleOrderTable, eq(scheduleOrderTable.workOrderId, orders.id))
    .where(
      and(
        eq(orders.workspaceId, workspaceId),
        or(
          inArray(orders.status, [...PLANNED_STATUSES]),
          alsoOrderId ? eq(orders.id, alsoOrderId) : undefined,
        ),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .orderBy(asc(orders.id));
}

/** The open operations of the orders, with what is left of them. */
export async function loadOperations(
  executor: Executor,
  list: readonly Pick<OrderFacts, "id" | "quantity">[],
  now: number,
): Promise<OperationFacts[]> {
  const all = await inChunks(
    list.map(({ id }) => id),
    (ids) =>
      executor
        .select({
          row: operations,
          pinnedStart: scheduleOperationTable.pinnedStartAt,
          needBy: scheduleOperationTable.needBy,
          needByPinned: scheduleOperationTable.needByPinned,
        })
        .from(operations)
        .leftJoin(
          scheduleOperationTable,
          eq(scheduleOperationTable.operationId, operations.id),
        )
        .where(inArray(operations.workOrderId, ids))
        .orderBy(asc(operations.position), asc(operations.id)),
  );
  const open = all.filter(
    ({ row }) => row.status !== "done" && row.status !== "cancelled",
  );
  const ids = open.map(({ row }) => row.id);
  const links = await inChunks(ids, (chunk) =>
    executor
      .select({
        id: workOrderDependencyTable.operationId,
        before: workOrderDependencyTable.dependsOnId,
      })
      .from(workOrderDependencyTable)
      .where(inArray(workOrderDependencyTable.operationId, chunk)),
  );
  const time = await inChunks(ids, (chunk) =>
    executor
      .select({
        id: timeEntryTable.operationId,
        kind: timeEntryTable.workKind,
        start: timeEntryTable.startTime,
        end: timeEntryTable.endTime,
      })
      .from(timeEntryTable)
      .where(inArray(timeEntryTable.operationId, chunk))
      .orderBy(asc(timeEntryTable.startTime), asc(timeEntryTable.id)),
  );
  const reports = await inChunks(ids, (chunk) =>
    executor
      .select({
        id: workOrderQuantityTable.operationId,
        at: max(workOrderQuantityTable.recordedAt),
      })
      .from(workOrderQuantityTable)
      .where(inArray(workOrderQuantityTable.operationId, chunk))
      .groupBy(workOrderQuantityTable.operationId),
  );
  const isOpen = new Set(ids);
  const before = group(links, ({ id }) => id);
  const spent = group(time, ({ id }) => id ?? "");
  const reported = new Map(reports.map((row) => [row.id, row.at]));
  const wanted = new Map(list.map(({ id, quantity }) => [id, quantity]));
  const ofOrder = group(
    all.map(({ row }) => row),
    (row) => row.workOrderId,
  );
  return open.map(({ row, pinnedStart, needBy, needByPinned }) => {
    const entries = spent.get(row.id) ?? [];
    const running = entries.some((entry) => entry.end === null);
    const made = addDecimal(row.goodQuantity, row.scrappedQuantity);
    const short = shortBy(
      ofOrder.get(row.workOrderId) ?? [],
      row,
      wanted.get(row.workOrderId) ?? row.targetQuantity,
    );
    const left = remainingWork({
      setupMinutes: Number(row.setupMinutes),
      runMinutes: Number(row.runMinutes),
      piecesLeft: Math.max(
        Number(short),
        Number(row.targetQuantity) - Number(made),
      ),
      hasPieces: compareDecimal(made, "0") > 0,
      lastReportAt: reported.get(row.id)?.getTime() ?? null,
      time: entries.map((entry) => ({
        start: entry.start.getTime(),
        end: entry.end?.getTime() ?? Math.max(now, entry.start.getTime()),
        setup: entry.kind === "setup",
      })),
    });
    const began =
      running || row.status === "in_progress" || row.status === "paused";
    return {
      id: row.id,
      orderId: row.workOrderId,
      position: row.position,
      processId: row.processId,
      skillId: row.skillId,
      workCenterId: row.workCenterId,
      assigneeId: row.assigneeId,
      running,
      startedAt: began
        ? (row.startedAt ?? entries[0]?.start ?? new Date(now))
        : null,
      ...left,
      dependsOn: (before.get(row.id) ?? [])
        .map((link) => link.before)
        .filter((id) => isOpen.has(id)),
      pinnedStart,
      needBy: needByPinned ? needBy : null,
    };
  });
}

async function loadPeople(
  executor: Executor,
  input: {
    workspaceId: string;
    skills: boolean;
    staffing: boolean;
    from: string;
    to: string;
  },
): Promise<PeopleFacts> {
  const { workspaceId, from, to } = input;
  const skilled = input.skills && (await isPeopleAppOn(workspaceId));
  const assignments = input.staffing
    ? await loadAssignments(executor, { workspaceId, from, to })
    : [];
  const rules = skilled ? await loadSkillRules(executor, workspaceId) : null;
  const passes = skilled
    ? await executor
        .select({
          operationId: skillPassTable.operationId,
          userId: skillPassTable.userId,
        })
        .from(skillPassTable)
        .innerJoin(operations, eq(operations.id, skillPassTable.operationId))
        .where(
          and(
            eq(operations.workspaceId, workspaceId),
            inArray(operations.status, [...OPEN_OPERATIONS]),
          ),
        )
    : [];
  const known = [
    ...new Set([
      ...assignments.map(({ userId }) => userId),
      ...(rules?.held.keys() ?? []),
      ...passes.map(({ userId }) => userId),
    ]),
  ].sort();
  const members = await membersOf(executor, workspaceId, known);
  const ids = known.filter((id) => members.has(id));
  return {
    assignments,
    rules,
    passes: new Set(
      passes.map(({ operationId, userId }) => `${operationId}|${userId}`),
    ),
    ids,
    profiles: await workProfiles(executor, workspaceId, ids),
    absences: group(
      await absencesBetween(executor, { workspaceId, from, to, userIds: ids }),
      ({ userId }) => userId,
    ),
  };
}

/** A held skill outlives a membership; nobody plans someone who left. */
async function membersOf(
  executor: Executor,
  workspaceId: string,
  userIds: readonly string[],
): Promise<Set<string>> {
  const rows = await inChunks(userIds, (chunk) =>
    executor
      .select({ id: workspaceUserTable.userId })
      .from(workspaceUserTable)
      .where(
        and(
          eq(workspaceUserTable.workspaceId, workspaceId),
          inArray(workspaceUserTable.userId, chunk),
        ),
      ),
  );
  return new Set(rows.flatMap(({ id }) => id ?? []));
}

/** Where each process can be done, and which work centers take work. */
async function loadPlaces(executor: Executor, workspaceId: string) {
  const centers = await executor
    .select({ id: workCenterTable.id, active: workCenterTable.active })
    .from(workCenterTable)
    .where(eq(workCenterTable.workspaceId, workspaceId));
  const links = await executor
    .select({
      processId: processWorkCenterTable.processId,
      workCenterId: processWorkCenterTable.workCenterId,
    })
    .from(processWorkCenterTable)
    .innerJoin(
      workCenterTable,
      eq(workCenterTable.id, processWorkCenterTable.workCenterId),
    )
    .where(eq(workCenterTable.workspaceId, workspaceId))
    .orderBy(asc(workCenterTable.name), asc(workCenterTable.id));
  const byProcess = new Map<string, string[]>();
  for (const [id, rows] of group(links, ({ processId }) => processId)) {
    byProcess.set(
      id,
      rows.map(({ workCenterId }) => workCenterId),
    );
  }
  return {
    active: new Set(centers.filter((row) => row.active).map((row) => row.id)),
    byProcess,
  };
}

export async function loadScheduleFacts(
  executor: Executor,
  input: {
    workspaceId: string;
    now: number;
    /** Also this order, whatever its status: "what if we did it". */
    alsoOrderId?: string;
  },
): Promise<ScheduleFacts> {
  const { workspaceId, now } = input;
  const horizon = now + HORIZON_DAYS * DAY_MS;
  const settings = await loadScheduleSettings(executor, workspaceId);
  const calendars = await loadCalendars(executor, workspaceId);
  const centers = await workCenterHours(executor, { workspaceId, calendars });
  const list = await loadOrders(executor, workspaceId, input.alsoOrderId);
  const steps = await loadOperations(executor, list, now);
  const materials = await loadMaterialLines(
    executor,
    list.map(({ id }) => id),
  );
  linkParts(list, steps, materials);
  const zone = calendars.workspace.timezone;
  return {
    now,
    horizon,
    settings,
    calendars,
    centers,
    ...(await loadPlaces(executor, workspaceId)),
    closures: await loadClosures(executor, { workspaceId, now, horizon }),
    orders: list,
    operations: steps,
    gaps: await loadGaps(executor, {
      workspaceId,
      orders: list,
      operations: steps,
      materials,
      today: localDay(new Date(now), zone),
    }),
    people: await loadPeople(executor, {
      workspaceId,
      skills: settings.skillsRequired,
      staffing:
        settings.staffingRequired ||
        [...calendars.sites.values()].some((site) => site.staffingRequired),
      // A day more on both sides: a night shift, and sites in other zones.
      from: addDays(localDay(new Date(now), zone), -2),
      to: addDays(localDay(new Date(horizon), zone), 1),
    }),
  };
}
