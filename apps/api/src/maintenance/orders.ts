import {
  and,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  columnTable,
  failureModeTable,
  maintenanceOrderTable,
  maintenanceOrderWorkCenterTable,
  maintenancePartTable,
  projectTable,
  registerItemTable,
  taskAssigneeTable,
  taskRegisterItemTable,
  taskTable,
  userTable,
  workCenterTable,
  workspaceTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { notHiddenProject } from "../project/visibility";
import { archivedTaskLanding } from "../task/archive";
import type { Transaction } from "../task/assignee-writes";
import {
  insertTaskInTransaction,
  prepareTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import { taskColumnJoin, taskGroupOf, taskGroupSql } from "../task/scope";
import { stopTaskTimers } from "../time-entry/stop-task-timers";
import {
  resolveTimezone,
  startOfLocalDayUtc,
  todayInTimezone,
} from "../utils/zoned-date";
import {
  openOrderTaskSql,
  refreshDownState,
  workCentersOfOrders,
} from "./down-state";
import { recordEvent, removeRecordData, takeNextNumber } from "./platform";
import { assertAsset, assertFailureMode, assertWorkCenters, bad } from "./refs";
import {
  allowedOrderActions,
  isClosedStatus,
  lockedFieldsIn,
  orderStatusOf,
  stampActuals,
} from "./status";
import type {
  OrderImpact,
  OrderSeverity,
  OrderSource,
  OrderStatus,
} from "./types";
import { escapeLike } from "./work-centers";

// Maintenance orders: a task plus a side record. The task carries the
// title, description, priority, assignees, comments, files, time and status;
// the record carries what a work order for a machine needs. Creating one
// creates both in one transaction; deleting the record keeps the task.

export type OrderRow = typeof maintenanceOrderTable.$inferSelect;
export type OrderRights = { update: boolean; delete: boolean };

export const ORDER_NOT_FOUND =
  "Maintenance order not found, or not in a project you can see";

const DEFAULT_LIST_LIMIT = 200;

/** The order, its workspace and its task's project, for access checks. */
export async function loadOrderAccess(id: string) {
  const [row] = await db
    .select({
      order: maintenanceOrderTable,
      projectId: taskTable.projectId,
      taskDeletedAt: taskTable.deletedAt,
    })
    .from(maintenanceOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .where(eq(maintenanceOrderTable.id, id))
    .limit(1);
  if (!row || row.taskDeletedAt) return null;
  return { ...row.order, projectId: row.projectId };
}

function baseSelect() {
  return db
    .select({
      order: maintenanceOrderTable,
      taskId: taskTable.id,
      projectId: taskTable.projectId,
      projectSlug: projectTable.slug,
      taskNumber: taskTable.number,
      title: taskTable.title,
      priority: taskTable.priority,
      dueDate: taskTable.dueDate,
      taskStatus: taskTable.status,
      assigneeId: taskTable.userId,
      assigneeName: userTable.name,
      columnGroup: columnTable.group,
    })
    .from(maintenanceOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, taskColumnJoin)
    .leftJoin(userTable, eq(userTable.id, taskTable.userId));
}

type SelectedRow = Awaited<
  ReturnType<ReturnType<typeof baseSelect>["where"]>
>[number];

function statusOfRow(row: SelectedRow): OrderStatus {
  return orderStatusOf(
    taskGroupOf(
      row.taskStatus,
      row.columnGroup ? { group: row.columnGroup } : null,
    ),
    Boolean(row.assigneeId),
  );
}

async function shapeOrders(rows: readonly SelectedRow[], rights: OrderRights) {
  if (rows.length === 0) return [];
  const orderIds = rows.map((row) => row.order.id);
  const extras = await db
    .select({
      orderId: maintenanceOrderWorkCenterTable.orderId,
      workCenterId: maintenanceOrderWorkCenterTable.workCenterId,
    })
    .from(maintenanceOrderWorkCenterTable)
    .where(inArray(maintenanceOrderWorkCenterTable.orderId, orderIds));
  const workCenterIds = [
    ...new Set([
      ...rows.map((row) => row.order.workCenterId),
      ...extras.map((extra) => extra.workCenterId),
    ]),
  ].filter((id): id is string => Boolean(id));
  const assetIds = [
    ...new Set(rows.map((row) => row.order.registerItemId)),
  ].filter((id): id is string => Boolean(id));
  const modeIds = [
    ...new Set(
      rows.flatMap((row) => [
        row.order.suspectedFailureModeId,
        row.order.actualFailureModeId,
      ]),
    ),
  ].filter((id): id is string => Boolean(id));
  const [workCenters, assets, modes] = await Promise.all([
    workCenterIds.length === 0
      ? []
      : db
          .select({ id: workCenterTable.id, name: workCenterTable.name })
          .from(workCenterTable)
          .where(inArray(workCenterTable.id, workCenterIds)),
    assetIds.length === 0
      ? []
      : db
          .select({
            id: registerItemTable.id,
            name: registerItemTable.name,
            code: registerItemTable.code,
          })
          .from(registerItemTable)
          .where(inArray(registerItemTable.id, assetIds)),
    modeIds.length === 0
      ? []
      : db
          .select({ id: failureModeTable.id, name: failureModeTable.name })
          .from(failureModeTable)
          .where(inArray(failureModeTable.id, modeIds)),
  ]);
  const wc = new Map(workCenters.map((row) => [row.id, row]));
  const asset = new Map(assets.map((row) => [row.id, row]));
  const mode = new Map(modes.map((row) => [row.id, row]));
  const ref = <T>(map: Map<string, T>, id: string | null) =>
    id ? (map.get(id) ?? null) : null;
  return rows.map((row) => {
    const { order } = row;
    const status = statusOfRow(row);
    return {
      id: order.id,
      workspaceId: order.workspaceId,
      number: order.number,
      task: {
        id: row.taskId,
        projectId: row.projectId,
        projectSlug: row.projectSlug,
        number: row.taskNumber,
        title: row.title,
        priority: row.priority,
        dueDate: row.dueDate,
        assigneeId: row.assigneeId,
        assigneeName: row.assigneeName,
      },
      status,
      source: order.source,
      severity: order.severity,
      impact: order.impact,
      takesOffline: order.takesOffline,
      workCenter: ref(wc, order.workCenterId),
      extraWorkCenters: extras
        .filter((extra) => extra.orderId === order.id)
        .map((extra) => wc.get(extra.workCenterId))
        .filter((value): value is { id: string; name: string } =>
          Boolean(value),
        ),
      asset: ref(asset, order.registerItemId),
      plannedStart: order.plannedStart,
      plannedEnd: order.plannedEnd,
      actualStart: order.actualStart,
      actualEnd: order.actualEnd,
      suspectedFailureMode: ref(mode, order.suspectedFailureModeId),
      actualFailureMode: ref(mode, order.actualFailureModeId),
      planId: order.planId,
      occurrenceDate: order.occurrenceDate,
      fromFloor: order.fromFloor,
      allowedActions: allowedOrderActions(status, rights),
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  });
}

export type ShapedOrder = Awaited<ReturnType<typeof shapeOrders>>[number];

/** SQL filter for a list's status choice. Needs the column join. */
export function statusFilterSql(
  status: "active" | "closed" | "all" | OrderStatus,
): SQL | undefined {
  switch (status) {
    case "all":
      return undefined;
    case "active":
      return sql`${taskGroupSql} not in ('completed', 'cancelled')`;
    case "closed":
      return sql`${taskGroupSql} in ('completed', 'cancelled')`;
    case "completed":
      return sql`${taskGroupSql} = 'completed'`;
    case "cancelled":
      return sql`${taskGroupSql} = 'cancelled'`;
    case "in_progress":
      return sql`${taskGroupSql} = 'started'`;
    case "open":
      return and(
        sql`${taskGroupSql} in ('backlog', 'unstarted')`,
        isNull(taskTable.userId),
      );
    case "assigned":
      return and(
        sql`${taskGroupSql} in ('backlog', 'unstarted')`,
        isNotNull(taskTable.userId),
      );
  }
}

export type ListOrdersQuery = {
  status?: "active" | "closed" | "all" | OrderStatus;
  source?: OrderSource;
  impact?: OrderImpact;
  workCenterId?: string;
  assetId?: string;
  planId?: string;
  assigneeId?: string;
  overdue?: "true";
  q?: string;
  limit?: number;
};

/** SQL: an open order whose due day is over in the workspace's zone. */
async function overdueSql(workspaceId: string): Promise<SQL | undefined> {
  const [row] = await db
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  const tz = resolveTimezone(row?.timezone);
  return and(
    lt(taskTable.dueDate, startOfLocalDayUtc(todayInTimezone(tz), tz)),
    openOrderTaskSql,
  );
}

export async function listOrders(
  workspaceId: string,
  query: ListOrdersQuery,
  hidden: readonly string[],
  rights: OrderRights,
) {
  const limit = query.limit ?? DEFAULT_LIST_LIMIT;
  const q = query.q?.trim();
  const rows = await baseSelect()
    .where(
      and(
        eq(maintenanceOrderTable.workspaceId, workspaceId),
        isNull(taskTable.deletedAt),
        notHiddenProject(taskTable.projectId, hidden),
        statusFilterSql(query.status ?? "active"),
        query.source
          ? eq(maintenanceOrderTable.source, query.source)
          : undefined,
        query.impact
          ? eq(maintenanceOrderTable.impact, query.impact)
          : undefined,
        query.planId
          ? eq(maintenanceOrderTable.planId, query.planId)
          : undefined,
        query.assetId
          ? eq(maintenanceOrderTable.registerItemId, query.assetId)
          : undefined,
        query.workCenterId
          ? or(
              eq(maintenanceOrderTable.workCenterId, query.workCenterId),
              sql`exists (select 1 from ${maintenanceOrderWorkCenterTable}
                where ${maintenanceOrderWorkCenterTable.orderId} = ${maintenanceOrderTable.id}
                  and ${maintenanceOrderWorkCenterTable.workCenterId} = ${query.workCenterId})`,
            )
          : undefined,
        query.assigneeId
          ? or(
              eq(taskTable.userId, query.assigneeId),
              sql`exists (select 1 from ${taskAssigneeTable}
                where ${taskAssigneeTable.taskId} = ${taskTable.id}
                  and ${taskAssigneeTable.userId} = ${query.assigneeId})`,
            )
          : undefined,
        query.overdue ? await overdueSql(workspaceId) : undefined,
        q
          ? or(
              ilike(taskTable.title, `%${escapeLike(q)}%`),
              ilike(maintenanceOrderTable.number, `%${escapeLike(q)}%`),
            )
          : undefined,
      ),
    )
    .orderBy(
      desc(maintenanceOrderTable.createdAt),
      desc(maintenanceOrderTable.id),
    )
    .limit(limit + 1);
  return {
    items: await shapeOrders(rows.slice(0, limit), rights),
    truncated: rows.length > limit,
  };
}

export async function getOrder(id: string, rights: OrderRights) {
  const rows = await baseSelect()
    .where(and(eq(maintenanceOrderTable.id, id), isNull(taskTable.deletedAt)))
    .limit(1);
  const [shaped] = await shapeOrders(rows, rights);
  if (!shaped) throw new HTTPException(404, { message: ORDER_NOT_FOUND });
  return shaped;
}

export async function orderIdOfTask(taskId: string) {
  const [row] = await db
    .select({ id: maintenanceOrderTable.id })
    .from(maintenanceOrderTable)
    .where(eq(maintenanceOrderTable.taskId, taskId))
    .limit(1);
  return row?.id ?? null;
}

// --- writes -----------------------------------------------------------------

export type OrderFieldsInput = {
  source?: OrderSource;
  severity?: OrderSeverity;
  impact?: OrderImpact;
  takesOffline?: boolean;
  workCenterId?: string | null;
  extraWorkCenterIds?: string[];
  assetId?: string | null;
  plannedStart?: string | null;
  plannedEnd?: string | null;
  suspectedFailureModeId?: string | null;
};

const toDate = (value: string | null | undefined) =>
  value === undefined ? undefined : value === null ? null : new Date(value);

/** A browser's clock may run a little ahead of the server's. */
const CLOCK_AHEAD_MS = 5 * 60_000;

/** Pure: refuses windows that end before they start. */
export function windowProblem(
  start: Date | null | undefined,
  end: Date | null | undefined,
  label: "planned" | "actual",
): string | null {
  if (start && end && end < start) {
    return label === "planned"
      ? "The planned end is before the planned start"
      : "The actual end is before the actual start";
  }
  return null;
}

/** Pure: an order with impact down must say what is down. */
export function downTargetProblem(fields: {
  impact: OrderImpact;
  workCenterId: string | null;
  assetId: string | null;
  extraWorkCenterIds: readonly string[];
}): string | null {
  if (
    fields.impact === "down" &&
    !fields.workCenterId &&
    !fields.assetId &&
    fields.extraWorkCenterIds.length === 0
  ) {
    return "Pick the work center or asset that is down";
  }
  return null;
}

/**
 * The active work center around an asset. An order that names only the asset
 * is still about that work center, so "down" must reach it.
 */
export async function workCenterOfAsset(
  workspaceId: string,
  assetId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: workCenterTable.id })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        eq(workCenterTable.registerItemId, assetId),
        eq(workCenterTable.active, true),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

/** `current`: a form sends every field back; one it kept is not checked again. */
async function checkRefs(
  workspaceId: string,
  input: OrderFieldsInput & { actualFailureModeId?: string | null },
  current?: OrderRow,
) {
  if (input.workCenterId && input.workCenterId !== current?.workCenterId) {
    await assertWorkCenters(workspaceId, [input.workCenterId], {
      activeOnly: true,
    });
  }
  if (input.extraWorkCenterIds?.length) {
    await assertWorkCenters(workspaceId, input.extraWorkCenterIds);
  }
  if (input.assetId) await assertAsset(workspaceId, input.assetId);
  if (input.suspectedFailureModeId) {
    await assertFailureMode(workspaceId, input.suspectedFailureModeId);
  }
  if (input.actualFailureModeId) {
    await assertFailureMode(workspaceId, input.actualFailureModeId);
  }
}

/** Links the order's asset to its task when the asset is offered there. */
async function linkAssetToTask(
  tx: Transaction,
  taskId: string,
  projectId: string,
  assetId: string,
  userId: string | null,
) {
  const [asset] = await tx
    .select({ projectIds: registerItemTable.projectIds })
    .from(registerItemTable)
    .where(eq(registerItemTable.id, assetId))
    .limit(1);
  if (!asset) return;
  if (asset.projectIds.length > 0 && !asset.projectIds.includes(projectId))
    return;
  await tx
    .insert(taskRegisterItemTable)
    .values({ taskId, registerItemId: assetId, createdBy: userId })
    .onConflictDoNothing();
}

export type NewOrderRecord = {
  workspaceId: string;
  projectId: string;
  taskId: string;
  userId: string | null;
  source: OrderSource;
  severity: OrderSeverity;
  impact: OrderImpact;
  takesOffline: boolean;
  workCenterId: string | null;
  extraWorkCenterIds: readonly string[];
  assetId: string | null;
  plannedStart: Date | null;
  plannedEnd: Date | null;
  suspectedFailureModeId: string | null;
  planId?: string | null;
  occurrenceDate?: string | null;
  fromFloor?: boolean;
};

/**
 * The side record of a task created in the same transaction: takes the next
 * readable number, writes the record, its extra work centers, the asset
 * link and a history entry.
 */
export async function insertOrderInTransaction(
  tx: Transaction,
  input: NewOrderRecord,
) {
  const number = await takeNextNumber(tx, {
    workspaceId: input.workspaceId,
    sequenceKey: "maintenance_order",
  });
  const [order] = await tx
    .insert(maintenanceOrderTable)
    .values({
      workspaceId: input.workspaceId,
      taskId: input.taskId,
      number,
      source: input.source,
      severity: input.severity,
      impact: input.impact,
      takesOffline: input.takesOffline,
      workCenterId: input.workCenterId,
      registerItemId: input.assetId,
      plannedStart: input.plannedStart,
      plannedEnd: input.plannedEnd,
      suspectedFailureModeId: input.suspectedFailureModeId,
      planId: input.planId ?? null,
      occurrenceDate: input.occurrenceDate ?? null,
      fromFloor: input.fromFloor ?? false,
      createdBy: input.userId,
    })
    .returning();
  if (!order) throw new Error("maintenance order insert returned nothing");
  const extras = input.extraWorkCenterIds.filter(
    (id) => id !== input.workCenterId,
  );
  if (extras.length > 0) {
    await tx
      .insert(maintenanceOrderWorkCenterTable)
      .values(
        extras.map((workCenterId) => ({ orderId: order.id, workCenterId })),
      )
      .onConflictDoNothing();
  }
  if (input.assetId) {
    await linkAssetToTask(
      tx,
      input.taskId,
      input.projectId,
      input.assetId,
      input.userId,
    );
  }
  await recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: "maintenance_order",
    recordId: order.id,
    action: "created",
    actorId: input.userId,
    changes: {
      number,
      source: input.source,
      impact: input.impact,
      workCenterId: input.workCenterId,
      assetId: input.assetId,
    },
  });
  return order;
}

export type CreateOrderInput = OrderFieldsInput & {
  title: string;
  description?: string;
  priority?: string;
  assigneeIds?: string[];
  dueDate?: string;
};

/** Creates the task and its order; publishes after the commit. */
export async function createOrder({
  workspaceId,
  projectId,
  userId,
  input,
  fromFloor = false,
}: {
  workspaceId: string;
  projectId: string;
  userId: string;
  input: CreateOrderInput;
  fromFloor?: boolean;
}) {
  await checkRefs(workspaceId, input);
  const impact = input.impact ?? "none";
  const extraWorkCenterIds = [...new Set(input.extraWorkCenterIds ?? [])];
  const assetId = input.assetId ?? null;
  const workCenterId =
    input.workCenterId ??
    (assetId ? await workCenterOfAsset(workspaceId, assetId) : null);
  const downProblem = downTargetProblem({
    impact,
    workCenterId,
    assetId,
    extraWorkCenterIds,
  });
  if (downProblem) bad(downProblem);
  const plannedStart = toDate(input.plannedStart) ?? null;
  const plannedEnd = toDate(input.plannedEnd) ?? null;
  const window = windowProblem(plannedStart, plannedEnd, "planned");
  if (window) bad(window);

  const landing = await archivedTaskLanding(db, projectId, "entry");
  const prepared = await prepareTaskCreate({
    projectId,
    currentUserId: userId,
    title: input.title.trim(),
    status: landing.status,
    description: input.description,
    priority: input.priority ?? (impact === "down" ? "urgent" : "medium"),
    assigneeIds: input.assigneeIds,
    dueDate: input.dueDate ? new Date(input.dueDate) : undefined,
  });
  const { task, order } = await db.transaction(async (tx) => {
    const task = await insertTaskInTransaction(tx, prepared);
    const order = await insertOrderInTransaction(tx, {
      workspaceId,
      projectId,
      taskId: task.id,
      userId,
      source: input.source ?? "reactive",
      severity: input.severity ?? "support_required",
      impact,
      takesOffline: input.takesOffline ?? false,
      workCenterId,
      extraWorkCenterIds,
      assetId,
      plannedStart,
      plannedEnd,
      suspectedFailureModeId: input.suspectedFailureModeId ?? null,
      fromFloor,
    });
    return { task, order };
  });
  await publishTaskCreated(task, prepared, { source: "maintenance" });
  await publishOrderCreated(order, projectId, userId);
  if (impact === "down") {
    await refreshDownState(
      workspaceId,
      [workCenterId, ...extraWorkCenterIds].filter((id): id is string =>
        Boolean(id),
      ),
      userId,
    );
  }
  return order;
}

export async function publishOrderCreated(
  order: OrderRow,
  projectId: string,
  userId: string | null,
) {
  // Ids and enums only: titles, notes and costs stay out of the bus.
  await publishEvent("maintenance.order_created", {
    workspaceId: order.workspaceId,
    orderId: order.id,
    taskId: order.taskId,
    projectId,
    source: order.source,
    impact: order.impact,
    fromFloor: order.fromFloor,
    userId,
  });
}

export type UpdateOrderInput = OrderFieldsInput & {
  actualStart?: string | null;
  actualEnd?: string | null;
  actualFailureModeId?: string | null;
};

async function currentStatus(order: OrderRow): Promise<OrderStatus> {
  const [row] = await db
    .select({
      status: taskTable.status,
      userId: taskTable.userId,
      group: columnTable.group,
    })
    .from(taskTable)
    .leftJoin(columnTable, taskColumnJoin)
    .where(eq(taskTable.id, order.taskId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: ORDER_NOT_FOUND });
  return orderStatusOf(
    taskGroupOf(row.status, row.group ? { group: row.group } : null),
    Boolean(row.userId),
  );
}

export async function updateOrder(
  order: OrderRow,
  userId: string,
  input: UpdateOrderInput,
) {
  const status = await currentStatus(order);
  if (isClosedStatus(status)) {
    const locked = lockedFieldsIn(input);
    if (locked.length > 0) {
      throw new HTTPException(409, {
        message:
          "This order is closed. Reopen its task to change more than the actual times and actual failure mode.",
      });
    }
  }
  await checkRefs(order.workspaceId, input, order);
  const beforeWorkCenters = await workCentersOfOrders([order.id]);
  const set: Partial<typeof maintenanceOrderTable.$inferInsert> = {};
  if (input.source !== undefined) set.source = input.source;
  if (input.severity !== undefined) set.severity = input.severity;
  if (input.impact !== undefined) set.impact = input.impact;
  if (input.takesOffline !== undefined) set.takesOffline = input.takesOffline;
  if (input.workCenterId !== undefined) set.workCenterId = input.workCenterId;
  if (input.assetId !== undefined) set.registerItemId = input.assetId;
  if (
    input.assetId &&
    input.assetId !== order.registerItemId &&
    input.workCenterId === undefined &&
    !order.workCenterId
  ) {
    set.workCenterId = await workCenterOfAsset(
      order.workspaceId,
      input.assetId,
    );
  }
  if (input.plannedStart !== undefined)
    set.plannedStart = toDate(input.plannedStart);
  if (input.plannedEnd !== undefined) set.plannedEnd = toDate(input.plannedEnd);
  if (input.actualStart !== undefined)
    set.actualStart = toDate(input.actualStart);
  if (input.actualEnd !== undefined) set.actualEnd = toDate(input.actualEnd);
  if (input.suspectedFailureModeId !== undefined) {
    set.suspectedFailureModeId = input.suspectedFailureModeId;
  }
  if (input.actualFailureModeId !== undefined) {
    set.actualFailureModeId = input.actualFailureModeId;
  }
  const merged = { ...order, ...set };
  const planned = windowProblem(
    merged.plannedStart,
    merged.plannedEnd,
    "planned",
  );
  if (planned) bad(planned);
  const actual = windowProblem(merged.actualStart, merged.actualEnd, "actual");
  if (actual) bad(actual);
  // What happened can't lie ahead: a wrong year would count years of downtime.
  const latest = Date.now() + CLOCK_AHEAD_MS;
  if ([set.actualStart, set.actualEnd].some((at) => at && +at > latest)) {
    bad("The actual start and end can't be in the future");
  }
  const extraIds =
    input.extraWorkCenterIds !== undefined
      ? [...new Set(input.extraWorkCenterIds)].filter(
          (id) => id !== merged.workCenterId,
        )
      : beforeWorkCenters.filter((id) => id !== merged.workCenterId);
  const downProblem = downTargetProblem({
    impact: merged.impact,
    workCenterId: merged.workCenterId,
    assetId: merged.registerItemId,
    extraWorkCenterIds: extraIds,
  });
  if (downProblem) bad(downProblem);

  const changes = diff(order, set, input.extraWorkCenterIds);
  await db.transaction(async (tx) => {
    if (Object.keys(set).length > 0) {
      await tx
        .update(maintenanceOrderTable)
        .set(set)
        .where(eq(maintenanceOrderTable.id, order.id));
    }
    if (input.extraWorkCenterIds !== undefined) {
      await tx
        .delete(maintenanceOrderWorkCenterTable)
        .where(eq(maintenanceOrderWorkCenterTable.orderId, order.id));
      if (extraIds.length > 0) {
        await tx.insert(maintenanceOrderWorkCenterTable).values(
          extraIds.map((workCenterId) => ({
            orderId: order.id,
            workCenterId,
          })),
        );
      }
    }
    if (input.assetId) {
      const [task] = await tx
        .select({ projectId: taskTable.projectId })
        .from(taskTable)
        .where(eq(taskTable.id, order.taskId))
        .limit(1);
      if (task) {
        await linkAssetToTask(
          tx,
          order.taskId,
          task.projectId,
          input.assetId,
          userId,
        );
      }
    }
    await recordEvent(tx, {
      workspaceId: order.workspaceId,
      recordType: "maintenance_order",
      recordId: order.id,
      action: "updated",
      actorId: userId,
      changes,
    });
  });
  await publishEvent("maintenance.order_updated", {
    workspaceId: order.workspaceId,
    orderId: order.id,
    taskId: order.taskId,
    // Field names only, for the audit log; never the values.
    changed: Object.keys(changes),
    userId,
  });
  const afterWorkCenters = await workCentersOfOrders([order.id]);
  await refreshDownState(
    order.workspaceId,
    [...new Set([...beforeWorkCenters, ...afterWorkCenters])],
    userId,
  );
}

function diff(
  before: Record<string, unknown>,
  set: Record<string, unknown>,
  extraWorkCenterIds?: readonly string[],
) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, value] of Object.entries(set)) {
    const from = before[key];
    const same =
      from instanceof Date && value instanceof Date
        ? from.getTime() === value.getTime()
        : from === value;
    if (!same) changes[key] = { from, to: value };
  }
  if (extraWorkCenterIds) {
    changes.extraWorkCenterIds = { from: null, to: extraWorkCenterIds };
  }
  return changes;
}

/**
 * Deletes the order record and keeps its task (trash the task itself to
 * remove the work). Its work centers come back up when it held them down.
 */
export async function deleteOrder(order: OrderRow, userId: string) {
  const workCenterIds = await workCentersOfOrders([order.id]);
  await db.transaction(async (tx) => {
    await tx
      .select({ id: maintenanceOrderTable.id })
      .from(maintenanceOrderTable)
      .where(eq(maintenanceOrderTable.id, order.id))
      .for("update");
    const [out] = await tx
      .select({ id: maintenancePartTable.id })
      .from(maintenancePartTable)
      .where(
        and(
          eq(maintenancePartTable.orderId, order.id),
          gt(maintenancePartTable.issuedQuantity, "0"),
        ),
      )
      .limit(1);
    // Without the order nobody could bring them back, and what the repair
    // used would be gone from the machine's history.
    if (out) {
      throw new HTTPException(409, {
        message:
          "Parts were issued to this order. Bring them back first, or complete or cancel the order instead.",
      });
    }
    await tx
      .delete(maintenanceOrderTable)
      .where(eq(maintenanceOrderTable.id, order.id));
    // Its links, history, favourites and recent visits go with it; only the
    // "deleted" entry below stays.
    await removeRecordData(tx, {
      workspaceId: order.workspaceId,
      recordType: "maintenance_order",
      recordId: order.id,
    });
    await recordEvent(tx, {
      workspaceId: order.workspaceId,
      recordType: "maintenance_order",
      recordId: order.id,
      action: "deleted",
      actorId: userId,
      changes: { number: order.number, taskId: order.taskId },
    });
  });
  await publishEvent("maintenance.order_deleted", {
    workspaceId: order.workspaceId,
    orderId: order.id,
    taskId: order.taskId,
    // The record is gone: the audit entry is labelled with its number.
    number: order.number,
    userId,
  });
  await refreshDownState(order.workspaceId, workCenterIds, userId);
  return { id: order.id };
}

/**
 * After task status changes, trashing or restoring: the orders of those
 * tasks take their new status, stamp or clear their actual times, publish
 * the transition, and refresh the down state of their work centers.
 */
export async function syncOrdersForTasks(
  taskIds: readonly string[],
  actorId: string | null,
  now = new Date(),
) {
  if (taskIds.length === 0) return;
  const rows = await db
    .select({
      order: maintenanceOrderTable,
      taskStatus: taskTable.status,
      assigneeId: taskTable.userId,
      deletedAt: taskTable.deletedAt,
      columnGroup: columnTable.group,
    })
    .from(maintenanceOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .leftJoin(columnTable, taskColumnJoin)
    .where(inArray(maintenanceOrderTable.taskId, [...taskIds]));
  if (rows.length === 0) return;
  const refresh = new Map<string, Set<string>>();
  for (const row of rows) {
    const { order } = row;
    const from = order.lastStatus as OrderStatus;
    const to = orderStatusOf(
      taskGroupOf(
        row.taskStatus,
        row.columnGroup ? { group: row.columnGroup } : null,
      ),
      Boolean(row.assigneeId),
    );
    if (from !== to) {
      const stamps = stampActuals(order, from, to, now, order.createdAt);
      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(maintenanceOrderTable)
          .set({ lastStatus: to, ...stamps })
          .where(
            and(
              eq(maintenanceOrderTable.id, order.id),
              eq(maintenanceOrderTable.lastStatus, from),
            ),
          )
          .returning({ id: maintenanceOrderTable.id });
        if (row) {
          await recordEvent(tx, {
            workspaceId: order.workspaceId,
            recordType: "maintenance_order",
            recordId: order.id,
            action: "status_changed",
            actorId,
            changes: { status: { from, to } },
          });
        }
        return row;
      });
      // Another delivery of the same change got there first.
      if (updated) {
        // The work is over for everyone on it, not only whoever closed it.
        if (isClosedStatus(to)) {
          await stopTaskTimers([order.taskId], actorId, now);
        }
        await publishEvent("maintenance.order_status_changed", {
          workspaceId: order.workspaceId,
          orderId: order.id,
          taskId: order.taskId,
          from,
          to,
          userId: actorId,
        });
        if (to === "completed") {
          await publishEvent("maintenance.order_completed", {
            workspaceId: order.workspaceId,
            orderId: order.id,
            taskId: order.taskId,
            userId: actorId,
          });
        }
      }
    }
    if (order.impact === "down") {
      const set = refresh.get(order.workspaceId) ?? new Set<string>();
      for (const id of await workCentersOfOrders([order.id])) set.add(id);
      refresh.set(order.workspaceId, set);
    }
  }
  for (const [workspaceId, ids] of refresh) {
    await refreshDownState(workspaceId, [...ids], actorId);
  }
}
