import { addDecimal, roundDecimal } from "@margaya/apps";
import {
  aliasedTable,
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  inspectionChecklistTable,
  itemMethodTable,
  itemTable,
  processTable,
  projectTable,
  registerItemTable,
  siteTable,
  skillTable,
  taskTable,
  unitTable,
  userTable,
  type WorkOrderPriority,
  type WorkOrderStatus,
  workCenterTable,
  workInstructionTable,
  workInstructionVersionTable,
  workOrderDependencyTable,
  workOrderOperationTable,
  workOrderStepTable,
  workOrderTable,
} from "../database/schema";
import { isInventoryAppOn } from "../inventory/platform";
import { notHiddenProject } from "../project/visibility";
import { projectedFinish } from "../schedule/service";
import { escapeLikePattern } from "../search/like-pattern";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { workspaceToday } from "../utils/timezone";
import { loadWorkOrder, type WorkOrderOperationRow } from "./service";
import { isOpenOrder, isUntouched, orderActions } from "./status";

// Reads of work orders: the list and one order. Orders of projects the
// caller can't see are left out; no answer here names a cost.

export type OrderReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
};

export type OrderSort =
  | "created"
  | "number"
  | "item"
  | "due"
  | "start"
  | "priority";

export type OrderFilter = {
  q?: string;
  /** Statuses, "open" (not finished yet) or "late". */
  status?: readonly (WorkOrderStatus | "open" | "late")[];
  priority?: WorkOrderPriority;
  itemId?: string;
  customerId?: string;
  projectId?: string;
  siteId?: string;
  workCenterId?: string;
  parentId?: string;
  /** The due date, both ends included. */
  from?: string;
  to?: string;
};

const orders = workOrderTable;
const operations = workOrderOperationTable;

const OPEN_STATUSES: WorkOrderStatus[] = [
  "draft",
  "released",
  "in_progress",
  "paused",
];

/** Not finished on the day it was due. */
export const isLateOrder = (today: string) =>
  and(inArray(orders.status, OPEN_STATUSES), sql`${orders.dueDate} < ${today}`);

/** The order's task and its project are not in the trash. */
export const isLiveOrder = and(
  isNull(taskTable.deletedAt),
  isNull(projectTable.deletedAt),
);

function orderConditions(
  reader: OrderReader,
  filter: OrderFilter,
  today: string,
): SQL | undefined {
  const pattern = filter.q ? `%${escapeLikePattern(filter.q)}%` : null;
  const wanted = filter.status ?? [];
  const statuses = wanted.filter(
    (status): status is WorkOrderStatus =>
      status !== "open" && status !== "late",
  );
  return and(
    eq(orders.workspaceId, reader.workspaceId),
    isLiveOrder,
    notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
    wanted.length > 0
      ? or(
          statuses.length > 0 ? inArray(orders.status, statuses) : undefined,
          wanted.includes("open")
            ? inArray(orders.status, OPEN_STATUSES)
            : undefined,
          wanted.includes("late") ? isLateOrder(today) : undefined,
        )
      : undefined,
    filter.priority ? eq(orders.priority, filter.priority) : undefined,
    filter.itemId ? eq(orders.itemId, filter.itemId) : undefined,
    filter.customerId ? eq(orders.customerId, filter.customerId) : undefined,
    filter.projectId ? eq(taskTable.projectId, filter.projectId) : undefined,
    filter.siteId ? eq(orders.siteId, filter.siteId) : undefined,
    filter.parentId ? eq(orders.parentWorkOrderId, filter.parentId) : undefined,
    filter.workCenterId
      ? exists(
          db
            .select({ one: sql`1` })
            .from(operations)
            .where(
              and(
                eq(operations.workOrderId, orders.id),
                eq(operations.workCenterId, filter.workCenterId),
              ),
            ),
        )
      : undefined,
    filter.from ? gte(orders.dueDate, filter.from) : undefined,
    filter.to ? lte(orders.dueDate, filter.to) : undefined,
    pattern
      ? or(
          ilike(orders.number, pattern),
          ilike(orders.reference, pattern),
          ilike(orders.customerName, pattern),
          ilike(itemTable.number, pattern),
          ilike(itemTable.name, pattern),
        )
      : undefined,
  );
}

const SORTS: Record<OrderSort, SQL> = {
  created: sql`${orders.createdAt}`,
  number: sql`${orders.number}`,
  item: sql`lower(${itemTable.number})`,
  due: sql`${orders.dueDate}`,
  start: sql`${orders.startDate}`,
  priority: sql`case ${orders.priority} when 'low' then 0 when 'normal' then 1 when 'high' then 2 else 3 end`,
};

const operationCount = (which: SQL) =>
  sql<number>`(select count(*)::int from ${operations} where ${operations.workOrderId} = ${orders.id} and ${which})`;

/** The first operation that is running or may start; the one to look at. */
const currentOperation = sql<
  string | null
>`(select ${operations.name} from ${operations} where ${operations.workOrderId} = ${orders.id} and ${operations.status} in ('in_progress', 'paused', 'ready') order by case ${operations.status} when 'in_progress' then 0 when 'paused' then 1 else 2 end, ${operations.position} limit 1)`;

const summaryColumns = {
  order: orders,
  item: {
    id: itemTable.id,
    number: itemTable.number,
    revision: itemTable.revision,
    name: itemTable.name,
    unit: unitTable.code,
  },
  project: { id: projectTable.id, name: projectTable.name },
  site: { id: siteTable.id, name: siteTable.name },
  operationCount: operationCount(sql`${operations.status} <> 'cancelled'`),
  doneCount: operationCount(sql`${operations.status} = 'done'`),
  currentOperation,
};

const summaryRows = () =>
  db
    .select(summaryColumns)
    .from(orders)
    .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(siteTable, eq(siteTable.id, orders.siteId));

type SummaryRow = Awaited<ReturnType<typeof summaryRows>>[number];

const isLate = (
  order: { status: WorkOrderStatus; dueDate: string | null },
  today: string,
) => isOpenOrder(order.status) && !!order.dueDate && order.dueDate < today;

function orderSummary({ order, ...row }: SummaryRow, today: string) {
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    priority: order.priority,
    item: row.item,
    quantity: roundDecimal(order.quantity),
    completedQuantity: roundDecimal(order.completedQuantity),
    scrappedQuantity: roundDecimal(order.scrappedQuantity),
    receivedQuantity: roundDecimal(order.receivedQuantity),
    startDate: order.startDate,
    dueDate: order.dueDate,
    late: isLate(order, today),
    project: row.project,
    site: row.site,
    taskId: order.taskId,
    reference: order.reference,
    customerName: order.customerName,
    customerId: order.customerId,
    deadlineType: order.deadlineType,
    operationCount: row.operationCount,
    doneOperationCount: row.doneCount,
    currentOperation: row.currentOperation,
    createdAt: order.createdAt,
  };
}

/** Adds when the last plan finishes each; null without Scheduling. */
async function withProjected<Order extends { id: string }>(
  workspaceId: string,
  rows: readonly Order[],
) {
  const plans = await projectedFinish(
    db,
    workspaceId,
    rows.map(({ id }) => id),
  );
  return rows.map((row) => ({ ...row, projected: plans.get(row.id) ?? null }));
}

export async function listOrders(
  reader: OrderReader,
  filter: OrderFilter,
  page: { sort: OrderSort; desc: boolean; limit: number; offset: number },
) {
  const today = await workspaceToday(reader.workspaceId);
  const where = orderConditions(reader, filter, today);
  const by = SORTS[page.sort];
  const [rows, [total]] = await Promise.all([
    summaryRows()
      .where(where)
      .orderBy(
        page.desc ? sql`${by} desc nulls last` : sql`${by} asc nulls last`,
        desc(orders.createdAt),
        // The orders of a series are created at the same moment.
        page.desc ? desc(orders.number) : asc(orders.number),
        desc(orders.id),
      )
      .limit(page.limit)
      .offset(page.offset),
    db
      .select({ value: count() })
      .from(orders)
      .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(where),
  ]);
  return {
    orders: await withProjected(
      reader.workspaceId,
      rows.map((row) => orderSummary(row, today)),
    ),
    total: total?.value ?? 0,
  };
}

async function peopleOf(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await db
        .select({ id: userTable.id, name: userTable.name })
        .from(userTable)
        .where(inArray(userTable.id, wanted))
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string | null) => (id ? (byId.get(id) ?? null) : null);
}

async function operationRows(orderId: string) {
  return db
    .select({
      operation: operations,
      process: { id: processTable.id, name: processTable.name },
      workCenter: { id: workCenterTable.id, name: workCenterTable.name },
      checklist: {
        id: inspectionChecklistTable.id,
        name: inspectionChecklistTable.name,
      },
      instruction: {
        id: workInstructionTable.id,
        number: workInstructionTable.number,
        name: workInstructionTable.name,
        versionId: workInstructionVersionTable.id,
        version: workInstructionVersionTable.version,
      },
      skill: { id: skillTable.id, name: skillTable.name },
    })
    .from(operations)
    .leftJoin(processTable, eq(processTable.id, operations.processId))
    .leftJoin(workCenterTable, eq(workCenterTable.id, operations.workCenterId))
    .leftJoin(
      inspectionChecklistTable,
      eq(inspectionChecklistTable.id, operations.inspectionChecklistId),
    )
    .leftJoin(
      workInstructionVersionTable,
      eq(workInstructionVersionTable.id, operations.instructionVersionId),
    )
    .leftJoin(
      workInstructionTable,
      eq(workInstructionTable.id, workInstructionVersionTable.instructionId),
    )
    .leftJoin(skillTable, eq(skillTable.id, operations.skillId))
    .where(eq(operations.workOrderId, orderId))
    .orderBy(asc(operations.position), asc(operations.id));
}

/** The operations of one order, with their steps and what they wait for. */
export async function orderOperations(orderId: string) {
  const rows = await operationRows(orderId);
  const ids = rows.map((row) => row.operation.id);
  const [steps, links, person] = await Promise.all([
    ids.length > 0
      ? db
          .select()
          .from(workOrderStepTable)
          .where(inArray(workOrderStepTable.operationId, ids))
          .orderBy(asc(workOrderStepTable.position), asc(workOrderStepTable.id))
      : [],
    ids.length > 0
      ? db
          .select()
          .from(workOrderDependencyTable)
          .where(inArray(workOrderDependencyTable.operationId, ids))
      : [],
    peopleOf(
      rows.flatMap(({ operation }) => [
        operation.assigneeId,
        operation.finishedBy,
      ]),
    ),
  ]);
  return rows.map(({ operation, ...row }) => ({
    id: operation.id,
    position: operation.position,
    name: operation.name,
    type: operation.type,
    status: operation.status,
    process: row.process,
    workCenter: row.workCenter,
    workCenterText: operation.workCenterText,
    setupMinutes: roundDecimal(operation.setupMinutes, 3),
    runMinutes: roundDecimal(operation.runMinutes, 4),
    targetQuantity: roundDecimal(operation.targetQuantity),
    goodQuantity: roundDecimal(operation.goodQuantity),
    scrappedQuantity: roundDecimal(operation.scrappedQuantity),
    reworkedQuantity: roundDecimal(operation.reworkedQuantity),
    assignee: person(operation.assigneeId),
    instruction: operation.instruction,
    checklist: row.checklist,
    workInstruction: row.instruction?.versionId
      ? {
          id: row.instruction.id ?? "",
          number: row.instruction.number ?? "",
          name: row.instruction.name ?? "",
          version: row.instruction.version ?? 0,
          versionId: row.instruction.versionId,
        }
      : null,
    instructionRequired: operation.instructionRequired,
    skill: row.skill,
    tools: operation.tools,
    parameters: operation.parameters,
    steps: steps
      .filter((step) => step.operationId === operation.id)
      .map((step) => ({
        id: step.id,
        kind: step.kind,
        label: step.label,
        help: step.help,
        required: step.required,
        min: step.min === null ? null : roundDecimal(step.min),
        max: step.max === null ? null : roundDecimal(step.max),
        unit: step.unit,
        options: step.options,
      })),
    dependsOn: links
      .filter((link) => link.operationId === operation.id)
      .map((link) => link.dependsOnId),
    reworkOfId: operation.reworkOfId,
    /** Nothing happened here yet: it can be changed freely or removed. */
    untouched: isUntouched(operation),
    startedAt: operation.startedAt,
    finishedAt: operation.finishedAt,
    finishedBy: person(operation.finishedBy),
    shortReason: operation.shortReason,
  }));
}

/** Minutes of setup and work the operation is planned to take. */
export function plannedMinutes(
  operation: Pick<
    WorkOrderOperationRow,
    "setupMinutes" | "runMinutes" | "targetQuantity"
  >,
): number {
  return (
    Number(operation.setupMinutes) +
    Number(operation.runMinutes) * Number(operation.targetQuantity)
  );
}

const parentItem = aliasedTable(itemTable, "related_item");

/** The orders above and below this one that the caller may see. */
async function relatedOrders(
  reader: OrderReader,
  order: { id: string; parentWorkOrderId: string | null },
) {
  const rows = await db
    .select({
      id: orders.id,
      number: orders.number,
      status: orders.status,
      dueDate: orders.dueDate,
      quantity: orders.quantity,
      completedQuantity: orders.completedQuantity,
      parentId: orders.parentWorkOrderId,
      item: {
        id: parentItem.id,
        number: parentItem.number,
        revision: parentItem.revision,
        name: parentItem.name,
        unit: unitTable.code,
      },
    })
    .from(orders)
    .innerJoin(parentItem, eq(parentItem.id, orders.itemId))
    .innerJoin(unitTable, eq(unitTable.id, parentItem.unitId))
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(orders.workspaceId, reader.workspaceId),
        isLiveOrder,
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
        or(
          eq(orders.parentWorkOrderId, order.id),
          order.parentWorkOrderId
            ? eq(orders.id, order.parentWorkOrderId)
            : undefined,
        ),
      ),
    )
    .orderBy(asc(orders.createdAt), asc(orders.id));
  const shown = rows.map(({ parentId: _, ...row }) => ({
    ...row,
    quantity: roundDecimal(row.quantity),
    completedQuantity: roundDecimal(row.completedQuantity),
  }));
  return {
    parent: shown.find((row) => row.id === order.parentWorkOrderId) ?? null,
    children: shown.filter((row) => row.id !== order.parentWorkOrderId),
  };
}

export async function orderDetail(
  reader: OrderReader & {
    can: (permission: Record<string, string[]>) => boolean;
  },
  orderId: string,
) {
  const { workspaceId } = reader;
  const order = await loadWorkOrder(db, workspaceId, orderId);
  const [
    [about],
    steps,
    related,
    person,
    inventoryOn,
    newest,
    today,
    projected,
  ] = await Promise.all([
    db
      .select({
        item: {
          id: itemTable.id,
          number: itemTable.number,
          revision: itemTable.revision,
          name: itemTable.name,
          unit: unitTable.code,
          decimals: unitTable.decimals,
          tracking: itemTable.tracking,
        },
        task: {
          id: taskTable.id,
          title: taskTable.title,
          number: taskTable.number,
          status: taskTable.status,
          assigneeId: taskTable.userId,
        },
        project: {
          id: projectTable.id,
          name: projectTable.name,
          slug: projectTable.slug,
        },
        site: { id: siteTable.id, name: siteTable.name },
        bin: { id: registerItemTable.id, code: registerItemTable.code },
      })
      .from(orders)
      .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(siteTable, eq(siteTable.id, orders.siteId))
      .leftJoin(registerItemTable, eq(registerItemTable.id, orders.outputBinId))
      .where(eq(orders.id, order.id)),
    orderOperations(order.id),
    relatedOrders(reader, order),
    peopleOf([
      order.createdBy,
      order.releasedBy,
      order.completedBy,
      order.closedBy,
      order.cancelledBy,
    ]),
    isInventoryAppOn(workspaceId),
    db
      .select({ id: itemMethodTable.id, version: itemMethodTable.version })
      .from(itemMethodTable)
      .where(
        and(
          eq(itemMethodTable.itemId, order.itemId),
          eq(itemMethodTable.status, "active"),
        ),
      ),
    workspaceToday(workspaceId),
    projectedFinish(db, workspaceId, [order.id]),
  ]);
  if (!about) throw new Error("The order's item is missing");
  const { slug, ...project } = about.project;
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    pausedFrom: order.pausedFrom,
    priority: order.priority,
    item: about.item,
    quantity: roundDecimal(order.quantity),
    scrapAllowance: roundDecimal(order.scrapAllowance),
    plannedQuantity: addDecimal(order.quantity, order.scrapAllowance),
    completedQuantity: roundDecimal(order.completedQuantity),
    scrappedQuantity: roundDecimal(order.scrappedQuantity),
    receivedQuantity: roundDecimal(order.receivedQuantity),
    startDate: order.startDate,
    dueDate: order.dueDate,
    late: isLate(order, today),
    projected: projected.get(order.id) ?? null,
    project,
    task: {
      id: about.task.id,
      key: formatTaskKey(slug, about.task.number),
      title: about.task.title,
      status: about.task.status,
      projectId: project.id,
    },
    site: about.site,
    outputBin: about.bin,
    method:
      order.methodVersion === null
        ? null
        : {
            id: order.methodId,
            version: order.methodVersion,
            copiedAt: order.methodCopiedAt,
          },
    newerMethodVersion:
      newest[0] && newest[0].id !== order.methodId ? newest[0].version : null,
    reference: order.reference,
    customerName: order.customerName,
    customerId: order.customerId,
    deadlineType: order.deadlineType,
    notes: order.notes,
    parent: related.parent,
    children: related.children,
    operations: steps,
    inventoryOn,
    allowedActions: orderActions(order, reader.can),
    createdBy: person(order.createdBy),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    releasedBy: person(order.releasedBy),
    releasedAt: order.releasedAt,
    startedAt: order.startedAt,
    completedBy: person(order.completedBy),
    completedAt: order.completedAt,
    closedBy: person(order.closedBy),
    closedAt: order.closedAt,
    cancelledBy: person(order.cancelledBy),
    cancelledAt: order.cancelledAt,
    cancelReason: order.cancelReason,
  };
}

/** The task's work order, or null; for the panel on the task page. */
export async function orderOfTask(reader: OrderReader, taskId: string) {
  const today = await workspaceToday(reader.workspaceId);
  const [row] = await summaryRows()
    .where(
      and(
        eq(orders.workspaceId, reader.workspaceId),
        eq(orders.taskId, taskId),
        isLiveOrder,
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
      ),
    )
    .limit(1);
  if (!row) return null;
  const [order] = await withProjected(reader.workspaceId, [
    orderSummary(row, today),
  ]);
  return order ?? null;
}

/** Summaries in the list's own order, for the CSV. */
export async function exportOrders(
  reader: OrderReader,
  filter: OrderFilter,
  limit: number,
) {
  const today = await workspaceToday(reader.workspaceId);
  const rows = await summaryRows()
    .where(orderConditions(reader, filter, today))
    .orderBy(desc(orders.createdAt), desc(orders.number), desc(orders.id))
    .limit(limit);
  return rows.map((row) => orderSummary(row, today));
}
