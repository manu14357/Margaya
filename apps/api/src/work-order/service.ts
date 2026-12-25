import { addDecimal, compareDecimal, fitsQuantityColumn } from "@margaya/apps";
import { and, asc, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  workOrderOperationTable as operationTable,
  projectTable,
  siteTable,
  taskTable,
  type WorkOrderDeadlineType,
  type WorkOrderPriority,
  type WorkOrderStatus,
  workOrderDependencyTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  type Executor,
  loadBins,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import {
  publishProductionChange,
  publishWorkOrderEvent,
  recordEvent,
  takeNextNumber,
} from "../production/platform";
import {
  WORK_ORDER_EVENTS,
  WORK_ORDER_RECORD_TYPE,
  type WorkOrderEventName,
} from "../production/types";
import {
  insertTaskInTransaction,
  type PreparedTaskCreate,
  prepareTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import { landingColumns, openToNewTasks } from "../task/landing";
import { entryColumn, PLANNED_STATUS } from "../task/scope";
import { assertTaskUnlocked } from "../task-approval/guards";
import { assertQuantityFitsUnit } from "../unit/service";
import { type PostingContext, STATUS_CONFLICT_CODE } from "../utils/posting";
import { getWorkspaceTimezone } from "../utils/timezone";
import { orderCustomer } from "./customer";
import { activeMethod, copyMethodOnto } from "./method-copy";
import { loadProductionSettings } from "./settings";
import { actionBetween, readinessChanges, workOrderMachine } from "./status";
import { cardFields, cardTitle, columnFor, moveCard } from "./task-card";

// Work orders as the other Production folders use them. The only writer of
// an order's status, dates and quantities asked for, and of an operation's
// routing fields. Progress counters belong to production-floor/operations.ts
// and work-order-material/service.ts.
//
// Lock order, so two postings never deadlock: the work order, then its
// operations, then its materials, then stock.

/** The order with its task's current project (who may see it). */
export type WorkOrderRow = typeof workOrderTable.$inferSelect & {
  projectId: string;
};
export type WorkOrderOperationRow = typeof operationTable.$inferSelect;

export const WORK_ORDER_NOT_FOUND = "Work order not found";
export const OPERATION_NOT_FOUND = "Operation not found";

const notFound = (message: string) => new HTTPException(404, { message });

/** 404 outside the workspace, or while its task is in the trash. */
export async function loadWorkOrder(
  executor: Executor,
  workspaceId: string,
  orderId: string,
): Promise<WorkOrderRow> {
  const [row] = await executor
    .select({ order: workOrderTable, projectId: taskTable.projectId })
    .from(workOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(workOrderTable.id, orderId),
        eq(workOrderTable.workspaceId, workspaceId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw notFound(WORK_ORDER_NOT_FOUND);
  return { ...row.order, projectId: row.projectId };
}

/** As loadWorkOrder, holding the row until the commit. Take it first. */
export async function lockWorkOrder(
  context: PostingContext,
  workspaceId: string,
  orderId: string,
): Promise<WorkOrderRow> {
  await context.tx
    .select({ id: workOrderTable.id })
    .from(workOrderTable)
    .where(
      and(
        eq(workOrderTable.id, orderId),
        eq(workOrderTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  // Read after the lock, so it is what the last writer left.
  return loadWorkOrder(context.tx, workspaceId, orderId);
}

/** The operation and its order, both locked, the order first. */
export async function lockOperation(
  context: PostingContext,
  workspaceId: string,
  operationId: string,
): Promise<{ order: WorkOrderRow; operation: WorkOrderOperationRow }> {
  const { tx } = context;
  const mine = and(
    eq(operationTable.id, operationId),
    eq(operationTable.workspaceId, workspaceId),
  );
  const [found] = await tx
    .select({ workOrderId: operationTable.workOrderId })
    .from(operationTable)
    .where(mine)
    .limit(1);
  if (!found) throw notFound(OPERATION_NOT_FOUND);
  const order = await lockWorkOrder(context, workspaceId, found.workOrderId);
  const [operation] = await tx
    .select()
    .from(operationTable)
    .where(mine)
    .for("update");
  if (!operation) throw notFound(OPERATION_NOT_FOUND);
  return { order, operation };
}

/** A positive quantity the item's unit can hold, or 400. */
export async function assertOrderQuantity(
  executor: Executor,
  workspaceId: string,
  itemId: string,
  input: { quantity: string; scrapAllowance: string },
) {
  const item = (await loadStockItems(executor, workspaceId, [itemId])).get(
    itemId,
  );
  if (!item) throw new HTTPException(400, { message: "Item not found" });
  for (const value of [input.quantity, input.scrapAllowance]) {
    if (!fitsQuantityColumn(value)) {
      throw new HTTPException(400, { message: "The quantity is not a number" });
    }
    assertQuantityFitsUnit(value, {
      code: item.unitCode,
      decimals: item.unitDecimals,
    });
  }
  if (compareDecimal(input.quantity, "0") <= 0) {
    throw new HTTPException(400, {
      message: "The quantity must be more than 0",
    });
  }
  if (compareDecimal(input.scrapAllowance, "0") < 0) {
    throw new HTTPException(400, {
      message: "The extra pieces can't be less than 0",
    });
  }
  return item;
}

/** A live site of the workspace, or 400. */
export async function assertOrderSite(
  executor: Executor,
  workspaceId: string,
  siteId: string,
): Promise<{ code: string }> {
  const [site] = await executor
    .select({ code: siteTable.code })
    .from(siteTable)
    .where(
      and(
        eq(siteTable.id, siteId),
        eq(siteTable.workspaceId, workspaceId),
        isNull(siteTable.archivedAt),
      ),
    )
    .limit(1);
  if (!site) throw new HTTPException(400, { message: "Site not found" });
  return site;
}

/** A usable bin of the order's site, or 400. */
export async function assertOutputBin(
  executor: Executor,
  workspaceId: string,
  siteId: string | null,
  binId: string,
): Promise<void> {
  const bin = (await loadBins(executor, workspaceId, [binId])).get(binId);
  if (!bin?.active) {
    throw new HTTPException(400, { message: "Stock location not found" });
  }
  if (siteId && bin.siteId !== siteId) {
    throw new HTTPException(400, {
      message: `${bin.code} belongs to another site`,
    });
  }
}

/** The only site of the workspace: nobody has to be asked then. */
async function onlySite(executor: Executor, workspaceId: string) {
  const sites = await executor
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(eq(siteTable.workspaceId, workspaceId), isNull(siteTable.archivedAt)),
    )
    .limit(2);
  return sites.length === 1 ? (sites[0]?.id ?? null) : null;
}

/**
 * Checks the order's card before the transaction that writes it: routes
 * call it first, so that a posting never waits for a second connection.
 */
export async function prepareOrderTask(
  executor: Executor,
  input: { projectId: string; userId: string; assigneeIds?: string[] },
): Promise<PreparedTaskCreate> {
  const landing = await columnFor(executor, input.projectId, "draft");
  const columns = landing
    ? []
    : await landingColumns(executor, input.projectId);
  return prepareTaskCreate({
    projectId: input.projectId,
    currentUserId: input.userId,
    assigneeIds: input.assigneeIds ?? [],
    title: "",
    status:
      landing?.column.slug ??
      entryColumn(columns.filter(openToNewTasks))?.slug ??
      PLANNED_STATUS,
  });
}

async function assertOrderProject(
  executor: Executor,
  workspaceId: string,
  projectId: string | null,
): Promise<string> {
  if (!projectId) {
    throw new HTTPException(422, {
      message:
        "Choose the project for this order, or a project for new orders in the Production settings",
    });
  }
  const [project] = await executor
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
  if (!project) throw notFound("Project not found");
  return project.id;
}

/** A task that becomes the card of a new order. */
async function adoptTask(
  { tx }: PostingContext,
  workspaceId: string,
  taskId: string,
): Promise<{ id: string; projectId: string }> {
  const [task] = await tx
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(taskTable.id, taskId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .for("update", { of: taskTable });
  if (!task || task.workspaceId !== workspaceId) {
    throw notFound("Task not found");
  }
  await assertTaskUnlocked(taskId, tx);
  const [taken] = await tx
    .select({ number: workOrderTable.number })
    .from(workOrderTable)
    .where(eq(workOrderTable.taskId, taskId))
    .limit(1);
  if (taken) {
    throw new HTTPException(409, {
      message: `This task already has work order ${taken.number}`,
    });
  }
  return task;
}

/** Creates a draft with its task and the active method copied onto it. */
export async function createWorkOrder(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    itemId: string;
    quantity: string;
    scrapAllowance?: string;
    /** Left out: the settings' project and site. */
    projectId?: string;
    siteId?: string | null;
    /** Where finished goods go; left out: the item's usual bin. */
    outputBinId?: string | null;
    startDate?: string | null;
    dueDate?: string | null;
    priority?: WorkOrderPriority;
    deadlineType?: WorkOrderDeadlineType;
    parentWorkOrderId?: string | null;
    reference?: string | null;
    customerName?: string | null;
    /** A customer of the workspace; its name when customerName is left out. */
    customerId?: string | null;
    notes?: string | null;
    assigneeIds?: string[];
    /** An existing task that becomes the order's card; its project counts. */
    taskId?: string | null;
    /** What prepareOrderTask answered for this project. */
    prepared?: PreparedTaskCreate;
  },
): Promise<{ id: string; number: string; taskId: string }> {
  const { tx, afterCommit } = context;
  const { workspaceId, userId } = input;
  const quantity = addDecimal(input.quantity, "0");
  const scrapAllowance = addDecimal(input.scrapAllowance ?? "0", "0");
  const item = await assertOrderQuantity(tx, workspaceId, input.itemId, {
    quantity,
    scrapAllowance,
  });
  if (item.kind === "service") {
    throw new HTTPException(422, { message: "A service can't be made" });
  }
  if (!item.active || item.revisionStatus === "obsolete") {
    throw new HTTPException(422, {
      message: `${stockItemLabel(item)} is not in use any more`,
    });
  }
  const startDate = input.startDate ?? null;
  const dueDate = input.dueDate ?? null;
  if (startDate && dueDate && startDate > dueDate) {
    throw new HTTPException(400, {
      message: "The start date is after the due date",
    });
  }
  const settings = await loadProductionSettings(tx, workspaceId);
  const siteId =
    input.siteId === undefined
      ? (settings.defaultSiteId ?? (await onlySite(tx, workspaceId)))
      : input.siteId;
  const site = siteId ? await assertOrderSite(tx, workspaceId, siteId) : null;
  if (input.outputBinId) {
    await assertOutputBin(tx, workspaceId, siteId, input.outputBinId);
  }
  if (input.parentWorkOrderId) {
    await loadWorkOrder(tx, workspaceId, input.parentWorkOrderId);
  }
  const adopted = input.taskId
    ? await adoptTask(context, workspaceId, input.taskId)
    : null;
  const projectId = await assertOrderProject(
    tx,
    workspaceId,
    adopted?.projectId ?? input.projectId ?? settings.defaultProjectId,
  );
  const priority = input.priority ?? "normal";
  const customer = input.customerId
    ? await orderCustomer(tx, workspaceId, input.customerId)
    : null;
  const card = cardFields(
    { priority, startDate, dueDate },
    await getWorkspaceTimezone(workspaceId, tx),
  );
  const number = await takeNextNumber(tx, {
    workspaceId,
    sequenceKey: WORK_ORDER_RECORD_TYPE,
    siteCode: site?.code ?? null,
  });

  let taskId: string;
  if (adopted) {
    taskId = adopted.id;
    await tx.update(taskTable).set(card).where(eq(taskTable.id, taskId));
    afterCommit(() =>
      publishEvent("task-relation.refresh", { projectId, userId }),
    );
  } else {
    const prepared = {
      ...(input.prepared?.projectId === projectId
        ? input.prepared
        : await prepareOrderTask(tx, {
            projectId,
            userId,
            assigneeIds: input.assigneeIds,
          })),
      ...card,
      title: cardTitle(number, item.name),
    };
    const task = await insertTaskInTransaction(tx, prepared);
    taskId = task.id;
    afterCommit(() =>
      publishTaskCreated(task, prepared, { source: "work_order" }),
    );
  }

  const method = await activeMethod(tx, item.id);
  const [order] = await tx
    .insert(workOrderTable)
    .values({
      workspaceId,
      number,
      taskId,
      itemId: item.id,
      priority,
      quantity,
      scrapAllowance,
      startDate,
      dueDate,
      siteId,
      outputBinId: input.outputBinId ?? null,
      parentWorkOrderId: input.parentWorkOrderId ?? null,
      methodId: method?.id ?? null,
      methodVersion: method?.version ?? null,
      methodCopiedAt: method ? new Date() : null,
      reference: input.reference?.trim() || null,
      customerId: customer?.id ?? null,
      customerName: input.customerName?.trim() || customer?.name || null,
      deadlineType: input.deadlineType ?? "soft",
      notes: input.notes?.trim() || null,
      createdBy: userId,
    })
    .returning();
  if (!order) throw new Error("The work order was not written");
  await copyMethodOnto(tx, {
    workspaceId,
    workOrderId: order.id,
    quantity,
    scrapAllowance,
    itemName: item.name,
    methodId: method?.id ?? null,
  });
  await recordEvent(tx, {
    workspaceId,
    recordType: WORK_ORDER_RECORD_TYPE,
    recordId: order.id,
    action: "created",
    actorId: userId,
    changes: {
      number,
      item: stockItemLabel(item),
      quantity,
      ...(method ? { methodVersion: method.version } : {}),
    },
  });
  announce(context, { ...order, projectId }, WORK_ORDER_EVENTS.created, userId);
  return { id: order.id, number, taskId };
}

/** After the commit: the event, then the hint to open screens. */
export function announce(
  { afterCommit }: PostingContext,
  order: WorkOrderRow,
  event: WorkOrderEventName | null,
  userId: string | null,
  changes?: Record<string, { old: string | null; new: string | null }>,
) {
  if (event) {
    afterCommit(() =>
      publishWorkOrderEvent(event, {
        workspaceId: order.workspaceId,
        projectId: order.projectId,
        taskId: order.taskId,
        userId,
        workOrder: {
          id: order.id,
          number: order.number,
          status: order.status,
        },
        ...(changes ? { changes } : {}),
      }),
    );
  }
  afterCommit(() =>
    publishProductionChange({
      workspaceId: order.workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: order.id,
      projectId: order.projectId,
    }),
  );
}

const STATUS_EVENT: Partial<Record<WorkOrderStatus, WorkOrderEventName>> = {
  completed: WORK_ORDER_EVENTS.completed,
  closed: WORK_ORDER_EVENTS.closed,
  cancelled: WORK_ORDER_EVENTS.cancelled,
};

/** 409 (STATUS_CONFLICT) with what the order's status does allow. */
export function statusConflict(
  order: Pick<WorkOrderRow, "status">,
  action: string,
): HTTPException {
  const message = `The order is ${order.status.replaceAll("_", " ")}, so this isn't possible now.`;
  return new HTTPException(409, {
    message,
    res: new Response(
      JSON.stringify({
        code: STATUS_CONFLICT_CODE,
        message,
        status: order.status,
        action,
        allowedActions: workOrderMachine.actionNames.filter((name) =>
          (workOrderMachine.actions[name].from as readonly string[]).includes(
            order.status,
          ),
        ),
      }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    ),
  });
}

/**
 * Moves a locked order to another status when the machine allows it (409
 * otherwise), moves its task to the mapped column and tells activity,
 * webhooks, notifications and open screens after the commit. The caller has
 * run its own checks. Asking for the status it has does nothing.
 */
export async function changeWorkOrderStatus(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    to: WorkOrderStatus;
    userId: string | null;
    reason?: string | null;
    /** When the work began, for a start that was sent later from offline. */
    startedAt?: Date;
    /** When its last operation was done, for work that is told later. */
    completedAt?: Date;
  },
): Promise<WorkOrderRow> {
  const { tx } = context;
  const { order, to, userId } = input;
  if (order.status === to) return order;
  const action = actionBetween(order, to);
  if (!action) throw statusConflict(order, to);
  const now = new Date();
  const reason = input.reason?.trim() || null;
  const stamps: Partial<typeof workOrderTable.$inferInsert> =
    action === "release"
      ? { releasedAt: now, releasedBy: userId }
      : action === "start"
        ? { startedAt: order.startedAt ?? input.startedAt ?? now }
        : action === "complete"
          ? {
              completedAt: input.completedAt ?? now,
              completedBy: userId,
              startedAt: order.startedAt ?? input.completedAt ?? now,
            }
          : action === "reopen"
            ? { completedAt: null, completedBy: null }
            : action === "close"
              ? { closedAt: now, closedBy: userId }
              : action === "cancel"
                ? {
                    cancelledAt: now,
                    cancelledBy: userId,
                    cancelReason: reason,
                  }
                : {};
  const [row] = await tx
    .update(workOrderTable)
    .set({
      ...stamps,
      status: to,
      pausedFrom:
        to === "paused" ? (order.status as "released" | "in_progress") : null,
    })
    .where(eq(workOrderTable.id, order.id))
    .returning();
  if (!row) throw notFound(WORK_ORDER_NOT_FOUND);
  const next = { ...row, projectId: order.projectId };
  if (action === "release") await refreshOperationReadiness(context, order.id);
  await moveCard(context, {
    taskId: order.taskId,
    projectId: order.projectId,
    status: to,
    userId,
  });
  await recordEvent(tx, {
    workspaceId: order.workspaceId,
    recordType: WORK_ORDER_RECORD_TYPE,
    recordId: order.id,
    action: "status_changed",
    actorId: userId,
    changes: {
      status: { from: order.status, to },
      ...(reason ? { reason } : {}),
    },
  });
  announce(
    context,
    next,
    action === "release"
      ? WORK_ORDER_EVENTS.released
      : (STATUS_EVENT[to] ?? WORK_ORDER_EVENTS.statusChanged),
    userId,
    { status: { old: order.status, new: to } },
  );
  return next;
}

/** After an operation is done or reopened: who may start now. */
export async function refreshOperationReadiness(
  { tx }: PostingContext,
  orderId: string,
): Promise<void> {
  const [order] = await tx
    .select({ status: workOrderTable.status })
    .from(workOrderTable)
    .where(eq(workOrderTable.id, orderId))
    .limit(1);
  if (!order) return;
  const operations = await tx
    .select({ id: operationTable.id, status: operationTable.status })
    .from(operationTable)
    .where(eq(operationTable.workOrderId, orderId))
    .orderBy(asc(operationTable.position), asc(operationTable.id));
  const links = await tx
    .select({
      operationId: workOrderDependencyTable.operationId,
      dependsOnId: workOrderDependencyTable.dependsOnId,
    })
    .from(workOrderDependencyTable)
    .innerJoin(
      operationTable,
      eq(operationTable.id, workOrderDependencyTable.operationId),
    )
    .where(eq(operationTable.workOrderId, orderId));
  const changes = readinessChanges(operations, links, order.status !== "draft");
  for (const [id, status] of changes) {
    await tx
      .update(operationTable)
      .set({ status })
      .where(eq(operationTable.id, id));
  }
}
