import { roundDecimal } from "@margaya/apps";
import {
  aliasedTable,
  and,
  asc,
  count,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  itemTable,
  operationBatchMemberTable,
  processTable,
  projectTable,
  siteTable,
  staffingAssignmentTable,
  taskTable,
  timeEntryTable,
  unitTable,
  userTable,
  type WorkOrderOperationStatus,
  type WorkOrderStatus,
  workCenterTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderTable,
} from "../database/schema";
import { picturesOfItems } from "../item/pictures";
import { machineStates } from "../machine-signal/states";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { notHiddenProject } from "../project/visibility";
import { escapeLikePattern } from "../search/like-pattern";
import {
  getWorkspaceTimezone,
  startOfLocalDayUtc,
  workspaceToday,
} from "../utils/timezone";
import { plannedMinutes } from "../work-order/queries";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { downSql, maintainedSql } from "./gates";
import type { FloorCard } from "./response";

// The cards of the floor: the queue of a work center, and one's own work.
// Orders of projects the reader can't see are left out.

export type FloorReader = {
  workspaceId: string;
  userId: string;
  hiddenProjectIds: readonly string[];
};

export type QueueFilter = {
  workCenterId?: string;
  status?: readonly WorkOrderOperationStatus[];
  assigneeId?: string;
  projectId?: string;
  q?: string;
};

const operations = workOrderOperationTable;
const orders = workOrderTable;
const assignee = aliasedTable(userTable, "floor_assignee");

export const MAX_CARDS = 500;
const MAX_RECENT = 12;
const RECENT_DAYS = 14;

const OPEN: WorkOrderOperationStatus[] = [
  "waiting",
  "ready",
  "in_progress",
  "paused",
];
/** Drafts are not on the floor yet; finished orders no longer. */
const ON_FLOOR: WorkOrderStatus[] = ["released", "in_progress", "paused"];

const orderPriority = sql`case ${orders.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`;

/** The places people set first, then priority, due date and order. */
export const QUEUE_ORDER: SQL[] = [
  sql`${operations.dispatchRank} asc nulls last`,
  sql`${orderPriority} asc`,
  sql`${orders.dueDate} asc nulls last`,
  asc(orders.number),
  asc(operations.position),
  asc(operations.id),
];

export const visibleOrder = (
  reader: Pick<FloorReader, "workspaceId" | "hiddenProjectIds">,
) =>
  and(
    eq(orders.workspaceId, reader.workspaceId),
    isNull(taskTable.deletedAt),
    isNull(projectTable.deletedAt),
    notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
  );

const cardRows = () =>
  db
    .select({
      operation: operations,
      order: orders,
      item: {
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        unit: unitTable.code,
      },
      project: { id: projectTable.id, name: projectTable.name },
      workCenter: { id: workCenterTable.id, name: workCenterTable.name },
      process: { id: processTable.id, name: processTable.name },
      assignee: { id: assignee.id, name: assignee.name },
    })
    .from(operations)
    .innerJoin(orders, eq(orders.id, operations.workOrderId))
    .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(workCenterTable, eq(workCenterTable.id, operations.workCenterId))
    .leftJoin(processTable, eq(processTable.id, operations.processId))
    .leftJoin(assignee, eq(assignee.id, operations.assigneeId));

type CardRow = Awaited<ReturnType<typeof cardRows>>[number];

/** The timers that run now at these operations. */
export async function runningTimers(
  operationIds: readonly string[],
  userId: string,
) {
  if (operationIds.length === 0) return [];
  const rows = await db
    .select({
      id: timeEntryTable.id,
      operationId: timeEntryTable.operationId,
      kind: timeEntryTable.workKind,
      userId: timeEntryTable.userId,
      name: userTable.name,
      startedAt: timeEntryTable.startTime,
    })
    .from(timeEntryTable)
    .leftJoin(userTable, eq(userTable.id, timeEntryTable.userId))
    .where(
      and(
        inArray(timeEntryTable.operationId, [...operationIds]),
        isNull(timeEntryTable.endTime),
      ),
    )
    .orderBy(asc(timeEntryTable.startTime));
  return rows.map((row) => ({
    operationId: row.operationId,
    timer: {
      id: row.id,
      kind: row.kind ?? ("labour" as const),
      user: row.userId ? { id: row.userId, name: row.name ?? "" } : null,
      mine: row.userId === userId,
      startedAt: row.startedAt,
    },
  }));
}

async function cardsOf(
  rows: readonly CardRow[],
  reader: FloorReader,
): Promise<FloorCard[]> {
  const ids = rows.map(({ operation }) => operation.id);
  const [today, timers, batched] = await Promise.all([
    workspaceToday(reader.workspaceId),
    runningTimers(ids, reader.userId),
    ids.length > 0
      ? db
          .select({ id: operationBatchMemberTable.operationId })
          .from(operationBatchMemberTable)
          .where(inArray(operationBatchMemberTable.operationId, ids))
      : [],
  ]);
  const inBatch = new Set(batched.map(({ id }) => id));
  const pictures = await picturesOfItems(
    reader.workspaceId,
    rows.map(({ item }) => item.id),
  );
  return rows.map(({ operation, order, ...row }) => ({
    id: operation.id,
    name: operation.name,
    status: operation.status,
    rework: operation.reworkOfId !== null,
    workCenter: row.workCenter,
    workCenterText: operation.workCenterText,
    process: row.process,
    inBatch: inBatch.has(operation.id),
    ranked: operation.dispatchRank !== null,
    assignee: row.assignee,
    order: {
      id: order.id,
      number: order.number,
      status: order.status,
      priority: order.priority,
      dueDate: order.dueDate,
      late:
        ON_FLOOR.includes(order.status) &&
        !!order.dueDate &&
        order.dueDate < today,
      customerName: order.customerName,
    },
    item: { ...row.item, picture: pictures.get(row.item.id) ?? null },
    project: row.project,
    targetQuantity: roundDecimal(operation.targetQuantity),
    goodQuantity: roundDecimal(operation.goodQuantity),
    scrappedQuantity: roundDecimal(operation.scrappedQuantity),
    plannedMinutes: Math.round(plannedMinutes(operation)),
    running: timers
      .filter(({ operationId }) => operationId === operation.id)
      .map(({ timer }) => timer),
  }));
}

/** One operation as a card; undefined when it is gone. */
export async function operationCard(
  reader: FloorReader,
  operationId: string,
): Promise<{ card: FloorCard; row: CardRow } | undefined> {
  const rows = await cardRows()
    .where(and(eq(operations.id, operationId), visibleOrder(reader)))
    .limit(1);
  const [row] = rows;
  const [card] = await cardsOf(rows, reader);
  return row && card ? { card, row } : undefined;
}

function assigneeCondition(reader: FloorReader, wanted: string | undefined) {
  if (!wanted) return undefined;
  if (wanted === "none") return isNull(operations.assigneeId);
  return eq(operations.assigneeId, wanted === "me" ? reader.userId : wanted);
}

/** Open work, in the order each work center takes it. */
export async function floorQueue(reader: FloorReader, filter: QueueFilter) {
  const pattern = filter.q ? `%${escapeLikePattern(filter.q)}%` : null;
  const where = and(
    visibleOrder(reader),
    inArray(orders.status, ON_FLOOR),
    inArray(operations.status, [...(filter.status ?? OPEN)]),
    // Work out at a supplier is not on the floor until it comes back.
    sql`not exists (select 1 from work_order_outside where work_order_outside.operation_id = ${operations.id} and work_order_outside.status = 'ordered')`,
    filter.workCenterId === "none"
      ? isNull(operations.workCenterId)
      : filter.workCenterId
        ? eq(operations.workCenterId, filter.workCenterId)
        : undefined,
    assigneeCondition(reader, filter.assigneeId),
    filter.projectId ? eq(taskTable.projectId, filter.projectId) : undefined,
    pattern
      ? or(
          ilike(operations.name, pattern),
          ilike(orders.number, pattern),
          ilike(orders.reference, pattern),
          ilike(orders.customerName, pattern),
          ilike(itemTable.number, pattern),
          ilike(itemTable.name, pattern),
        )
      : undefined,
  );
  const [rows, [total]] = await Promise.all([
    cardRows()
      .where(where)
      .orderBy(...QUEUE_ORDER)
      .limit(MAX_CARDS),
    db
      .select({ value: count() })
      .from(operations)
      .innerJoin(orders, eq(orders.id, operations.workOrderId))
      .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(where),
  ]);
  return { cards: await cardsOf(rows, reader), total: total?.value ?? 0 };
}

/** What the caller runs, what is theirs to do and where they worked last. */
export async function myWork(reader: FloorReader) {
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000);
  const mine = eq(timeEntryTable.userId, reader.userId);
  const [running, worked, reported] = await Promise.all([
    db
      .selectDistinct({ id: timeEntryTable.operationId })
      .from(timeEntryTable)
      .where(
        and(
          mine,
          isNull(timeEntryTable.endTime),
          isNotNull(timeEntryTable.operationId),
        ),
      ),
    db
      .select({
        id: timeEntryTable.operationId,
        at: sql<Date>`max(${timeEntryTable.startTime})`.mapWith(
          timeEntryTable.startTime,
        ),
      })
      .from(timeEntryTable)
      .where(
        and(
          mine,
          isNotNull(timeEntryTable.operationId),
          gte(timeEntryTable.startTime, since),
        ),
      )
      .groupBy(timeEntryTable.operationId),
    db
      .select({
        id: workOrderQuantityTable.operationId,
        at: sql<Date>`max(${workOrderQuantityTable.recordedAt})`.mapWith(
          workOrderQuantityTable.recordedAt,
        ),
      })
      .from(workOrderQuantityTable)
      .where(
        and(
          eq(workOrderQuantityTable.workspaceId, reader.workspaceId),
          eq(workOrderQuantityTable.recordedBy, reader.userId),
          gte(workOrderQuantityTable.recordedAt, since),
        ),
      )
      .groupBy(workOrderQuantityTable.operationId),
  ]);
  const now = new Set(running.flatMap(({ id }) => id ?? []));
  const last = new Map<string, number>();
  for (const { id, at } of [...worked, ...reported]) {
    if (id) last.set(id, Math.max(last.get(id) ?? 0, at.getTime()));
  }
  const named = [...new Set([...now, ...last.keys()])];
  const [known, assigned, todaySeconds, stationToday] = await Promise.all([
    named.length > 0
      ? cardRows().where(
          and(visibleOrder(reader), inArray(operations.id, named)),
        )
      : [],
    cardRows()
      .where(
        and(
          visibleOrder(reader),
          inArray(orders.status, ON_FLOOR),
          inArray(operations.status, OPEN),
          eq(operations.assigneeId, reader.userId),
        ),
      )
      .orderBy(...QUEUE_ORDER)
      .limit(100),
    secondsToday(reader),
    stationOfToday(reader),
  ]);
  const lastAt = (row: CardRow) => last.get(row.operation.id) ?? 0;
  const runs = known.filter(({ operation }) => now.has(operation.id));
  const recent = known
    .filter(({ operation }) => !now.has(operation.id))
    .sort((a, b) => lastAt(b) - lastAt(a))
    .slice(0, MAX_RECENT);
  const [runningCards, assignedCards, recentCards] = await Promise.all([
    cardsOf(runs, reader),
    cardsOf(
      assigned.filter(({ operation }) => !now.has(operation.id)),
      reader,
    ),
    cardsOf(recent, reader),
  ]);
  return {
    running: runningCards,
    assigned: assignedCards,
    recent: recentCards,
    todaySeconds,
    stationToday,
    serverTime: new Date(),
  };
}

/**
 * Where the staffing plan puts the caller today: the first place when there
 * are several, as the floor schedule reads it. Null when unplanned.
 */
async function stationOfToday(
  reader: FloorReader,
): Promise<{ id: string; name: string } | null> {
  const today = await workspaceToday(reader.workspaceId);
  const [row] = await db
    .select({ id: workCenterTable.id, name: workCenterTable.name })
    .from(staffingAssignmentTable)
    .innerJoin(
      workCenterTable,
      eq(workCenterTable.id, staffingAssignmentTable.workCenterId),
    )
    .where(
      and(
        eq(staffingAssignmentTable.workspaceId, reader.workspaceId),
        eq(staffingAssignmentTable.userId, reader.userId),
        eq(staffingAssignmentTable.day, today),
        eq(workCenterTable.active, true),
      ),
    )
    .orderBy(staffingAssignmentTable.createdAt, staffingAssignmentTable.id)
    .limit(1);
  return row ?? null;
}

/** Seconds of these entries with their corrections, up to now while one runs. */
export const entrySeconds = sql<number>`greatest(0, coalesce(sum(coalesce(${timeEntryTable.duration}, greatest(0, extract(epoch from (now() at time zone 'utc' - ${timeEntryTable.startTime}))))), 0))::int`;

async function secondsToday(reader: FloorReader): Promise<number> {
  const [today, timezone] = await Promise.all([
    workspaceToday(reader.workspaceId),
    getWorkspaceTimezone(reader.workspaceId),
  ]);
  const [row] = await db
    .select({ seconds: entrySeconds })
    .from(timeEntryTable)
    .innerJoin(operations, eq(operations.id, timeEntryTable.operationId))
    .where(
      and(
        eq(timeEntryTable.userId, reader.userId),
        eq(operations.workspaceId, reader.workspaceId),
        gte(timeEntryTable.startTime, startOfLocalDayUtc(today, timezone)),
      ),
    );
  return row?.seconds ?? 0;
}

/** The stations of the floor and how much waits at each. */
export async function floorWorkCenters(reader: FloorReader) {
  const maintenance = await isWorkspaceAppEnabled(
    reader.workspaceId,
    MAINTENANCE_APP_KEY,
  );
  const [centers, counts, machines] = await Promise.all([
    db
      .select({
        id: workCenterTable.id,
        name: workCenterTable.name,
        site: { id: siteTable.id, name: siteTable.name },
        down: maintenance ? downSql : sql<boolean>`false`,
        maintained: maintenance ? maintainedSql : sql<boolean>`false`,
      })
      .from(workCenterTable)
      .leftJoin(siteTable, eq(siteTable.id, workCenterTable.siteId))
      .where(
        and(
          eq(workCenterTable.workspaceId, reader.workspaceId),
          eq(workCenterTable.active, true),
        ),
      )
      .orderBy(asc(workCenterTable.name)),
    db
      .select({
        workCenterId: operations.workCenterId,
        status: operations.status,
        value: count(),
      })
      .from(operations)
      .innerJoin(orders, eq(orders.id, operations.workOrderId))
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(
        and(
          visibleOrder(reader),
          inArray(orders.status, ON_FLOOR),
          inArray(operations.status, OPEN),
        ),
      )
      .groupBy(operations.workCenterId, operations.status),
    machineStates(reader.workspaceId),
  ]);
  const of = (id: string | null, ...statuses: WorkOrderOperationStatus[]) =>
    counts
      .filter(
        (row) =>
          row.workCenterId === id &&
          (statuses.length === 0 || statuses.includes(row.status)),
      )
      .reduce((sum, row) => sum + row.value, 0);
  return {
    workCenters: centers.map((center) => ({
      ...center,
      ready: of(center.id, "ready", "paused"),
      running: of(center.id, "in_progress"),
      waiting: of(center.id, "waiting"),
      machine: machines.get(center.id) ?? null,
    })),
    unassigned: of(null),
  };
}
