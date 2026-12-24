import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  configurationOf,
  configureNewOrder,
  reapplyConfiguredOrder,
} from "../configurator/configure";
import {
  itemTable,
  projectTable,
  taskTable,
  type WorkOrderDeadlineType,
  type WorkOrderPriority,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { type Executor, loadBins, loadStockItems } from "../inventory/catalog";
import { removeRecordData } from "../production/platform";
import { WORK_ORDER_EVENTS, WORK_ORDER_RECORD_TYPE } from "../production/types";
import { shortBy } from "../production-floor/progress";
import { loadOrderOperations } from "../production-floor/reports";
import { diffFields } from "../record-event/service";
import type { PreparedTaskCreate } from "../task/controllers/create-task";
import { shiftDate } from "../utils/calendar-date";
import { type PostingContext, withSafePosting } from "../utils/posting";
import { getWorkspaceTimezone } from "../utils/timezone";
import {
  materialOnOrder,
  recalculateRequirements,
} from "../work-order-material/service";
import { type OrderCall, onOrder, orderHistory } from "./action";
import { nextCustomer } from "./customer";
import { MAX_SERIES } from "./limits";
import { activeMethod, copyMethodOnto } from "./method-copy";
import { plannedPieces } from "./quantities";
import {
  announce,
  assertOrderQuantity,
  assertOrderSite,
  assertOutputBin,
  createWorkOrder,
  refreshOperationReadiness,
  statusConflict,
  type WorkOrderRow,
} from "./service";
import { editAllowed, type OrderEdit } from "./status";
import { cardFields } from "./task-card";

// Changing, copying and removing orders. Their status moves in lifecycle.ts.

export function assertEdit(edit: OrderEdit, order: WorkOrderRow) {
  if (!editAllowed(edit, order.status)) throw statusConflict(order, edit);
}

export type OrderPatch = {
  quantity?: string;
  scrapAllowance?: string;
  siteId?: string | null;
  outputBinId?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  priority?: WorkOrderPriority;
  deadlineType?: WorkOrderDeadlineType;
  reference?: string | null;
  customerName?: string | null;
  customerId?: string | null;
  notes?: string | null;
};

const text = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() || null;

/** The site can change until something moved between the order and stock. */
async function checkSite(
  context: PostingContext,
  order: WorkOrderRow,
  siteId: string | null,
) {
  if (siteId) await assertOrderSite(context.tx, order.workspaceId, siteId);
  else if (order.status !== "draft") {
    throw new HTTPException(422, { message: "A released order needs a site" });
  }
  const moved =
    compareDecimal(order.receivedQuantity, "0") > 0 ||
    (await materialOnOrder(context.tx, order.id)).length > 0;
  if (moved) {
    throw new HTTPException(409, {
      message: "Stock already moved for this order, so its site can't change",
    });
  }
}

/** Every open order can change; what was made already limits how far. */
export async function updateOrder(
  call: OrderCall & { patch: OrderPatch },
): Promise<void> {
  const { patch, userId } = call;
  await onOrder(call, "order_update", async (order, context) => {
    assertEdit("update", order);
    const { tx } = context;
    const quantity = addDecimal(patch.quantity ?? order.quantity, "0");
    const scrapAllowance = addDecimal(
      patch.scrapAllowance ?? order.scrapAllowance,
      "0",
    );
    const resized =
      compareDecimal(quantity, order.quantity) !== 0 ||
      compareDecimal(scrapAllowance, order.scrapAllowance) !== 0;
    if (resized) {
      await assertOrderQuantity(tx, order.workspaceId, order.itemId, {
        quantity,
        scrapAllowance,
      });
      if (compareDecimal(quantity, order.completedQuantity) < 0) {
        throw new HTTPException(409, {
          message: `${roundDecimal(order.completedQuantity)} pieces are finished already`,
        });
      }
    }
    const startDate =
      patch.startDate === undefined ? order.startDate : patch.startDate;
    const dueDate = patch.dueDate === undefined ? order.dueDate : patch.dueDate;
    if (startDate && dueDate && startDate > dueDate) {
      throw new HTTPException(400, {
        message: "The start date is after the due date",
      });
    }
    const siteId = patch.siteId === undefined ? order.siteId : patch.siteId;
    if (siteId !== order.siteId) await checkSite(context, order, siteId);
    let outputBinId =
      patch.outputBinId === undefined ? order.outputBinId : patch.outputBinId;
    if (patch.outputBinId) {
      await assertOutputBin(tx, order.workspaceId, siteId, patch.outputBinId);
    } else if (siteId !== order.siteId) {
      outputBinId = null;
    }
    const next = {
      quantity,
      scrapAllowance,
      startDate,
      dueDate,
      siteId,
      outputBinId,
      priority: patch.priority ?? order.priority,
      deadlineType: patch.deadlineType ?? order.deadlineType,
      reference:
        text(patch.reference) ??
        (patch.reference === undefined ? order.reference : null),
      ...(await nextCustomer(tx, order.workspaceId, order, patch)),
      notes:
        text(patch.notes) ?? (patch.notes === undefined ? order.notes : null),
    };
    const changes = diffFields(
      {
        ...order,
        quantity: roundDecimal(order.quantity),
        scrapAllowance: roundDecimal(order.scrapAllowance),
      },
      next,
      Object.keys(next),
    );
    if (Object.keys(changes).length === 0) return;
    const [row] = await tx
      .update(workOrderTable)
      .set(next)
      .where(eq(workOrderTable.id, order.id))
      .returning();
    if (!row) return;
    const updated = { ...row, projectId: order.projectId };
    if (resized) {
      await tx
        .update(workOrderOperationTable)
        .set({ targetQuantity: plannedPieces(updated) })
        .where(
          and(
            eq(workOrderOperationTable.workOrderId, order.id),
            isNull(workOrderOperationTable.reworkOfId),
            ne(workOrderOperationTable.status, "cancelled"),
          ),
        );
      await recalculateRequirements(context, updated);
      if (compareDecimal(quantity, order.quantity) > 0) {
        await reopenShortOperations(context, updated, userId);
      }
    }
    if (changes.priority || changes.startDate || changes.dueDate) {
      await tx
        .update(taskTable)
        .set(
          cardFields(
            updated,
            await getWorkspaceTimezone(order.workspaceId, tx),
          ),
        )
        .where(eq(taskTable.id, order.taskId));
      context.afterCommit(() =>
        publishEvent("task-relation.refresh", {
          projectId: order.projectId,
          userId,
        }),
      );
    }
    // A site and a bin are ids: the history says which one by name.
    if (changes.siteId) {
      changes.siteId = {
        from: await siteCode(context, order, order.siteId),
        to: await siteCode(context, order, siteId),
      };
    }
    if (changes.outputBinId) {
      const bins = await loadBins(
        tx,
        order.workspaceId,
        [order.outputBinId, outputBinId].filter((id) => id !== null),
      );
      changes.outputBinId = {
        from: bins.get(order.outputBinId ?? "")?.code ?? null,
        to: bins.get(outputBinId ?? "")?.code ?? null,
      };
    }
    await orderHistory(context, order, userId, "updated", changes);
    announce(context, updated, null, userId);
  });
}

/**
 * More pieces are wanted now than finished operations made: they open again,
 * or nobody on the floor would see that the rest is still to do.
 */
async function reopenShortOperations(
  context: PostingContext,
  order: WorkOrderRow,
  userId: string,
) {
  const { operations } = await loadOrderOperations(context.tx, order.id);
  const short = operations.filter(
    (one) =>
      one.status === "done" &&
      !one.reworkOfId &&
      compareDecimal(shortBy(operations, one, order.quantity), "0") > 0,
  );
  if (short.length === 0) return;
  await context.tx
    .update(workOrderOperationTable)
    .set({
      status: "paused",
      finishedAt: null,
      finishedBy: null,
      shortReason: null,
    })
    .where(
      inArray(
        workOrderOperationTable.id,
        short.map(({ id }) => id),
      ),
    );
  for (const { name } of short) {
    await orderHistory(context, order, userId, "operation_reopened", {
      operation: name,
    });
  }
  await refreshOperationReadiness(context, order.id);
}

async function siteCode(
  context: PostingContext,
  order: WorkOrderRow,
  siteId: string | null,
) {
  if (!siteId) return null;
  try {
    return (await assertOrderSite(context.tx, order.workspaceId, siteId)).code;
  } catch {
    // Archived since: nobody can pick it any more.
    return null;
  }
}

/** Removes a draft. Its task stays; the route may send it to the trash. */
export async function deleteOrder(
  call: OrderCall,
): Promise<{ taskId: string }> {
  return onOrder(call, "order_delete", async (order, context) => {
    assertEdit("delete", order);
    const { tx } = context;
    await removeRecordData(tx, {
      workspaceId: order.workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: order.id,
    });
    await tx.delete(workOrderTable).where(eq(workOrderTable.id, order.id));
    await orderHistory(context, order, call.userId, "deleted", {
      number: order.number,
    });
    announce(context, order, WORK_ORDER_EVENTS.deleted, call.userId);
    return { taskId: order.taskId };
  });
}

/** Throws the draft's operations and materials away and copies them anew. */
export async function copyMethodAgain(call: OrderCall): Promise<void> {
  await onOrder(call, "order_copy_method", async (order, context) => {
    assertEdit("copy_method", order);
    const { tx } = context;
    const [item] = await tx
      .select({ name: itemTable.name })
      .from(itemTable)
      .where(eq(itemTable.id, order.itemId));
    const method = await activeMethod(tx, order.itemId);
    await tx
      .delete(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, order.id));
    await tx
      .delete(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, order.id));
    await copyMethodOnto(tx, {
      workspaceId: order.workspaceId,
      workOrderId: order.id,
      quantity: order.quantity,
      scrapAllowance: order.scrapAllowance,
      itemName: item?.name ?? order.number,
      methodId: method?.id ?? null,
    });
    await tx
      .update(workOrderTable)
      .set({
        methodId: method?.id ?? null,
        methodVersion: method?.version ?? null,
        methodCopiedAt: method ? new Date() : null,
      })
      .where(eq(workOrderTable.id, order.id));
    await reapplyConfiguredOrder(context, order);
    await orderHistory(context, order, call.userId, "method_copied", {
      version: method?.version ?? null,
    });
    announce(context, order, null, call.userId);
  });
}

type Created = { id: string; number: string; taskId: string };

/** One posting that has no order to lock yet; the key makes a retry safe. */
export async function creating<Result>(
  call: {
    workspaceId: string;
    userId: string;
    idempotencyKey?: string | null;
  },
  scope: string,
  run: (context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `production.${scope}`,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: "new",
      idempotencyKey: call.idempotencyKey,
      lock: async () => true,
    },
    (_, context) => run(context),
  );
  return result;
}

/**
 * A new draft like this order, with the item's method as it is now, or with
 * the same chosen options when it has some.
 */
export function duplicateOrder(
  call: Omit<OrderCall, "orderId"> & {
    order: WorkOrderRow;
    quantity?: string;
    startDate?: string | null;
    dueDate?: string | null;
    prepared: PreparedTaskCreate;
  },
): Promise<Created> {
  const { order } = call;
  return creating(call, "order_duplicate", async (context) => {
    const created = await createWorkOrder(context, {
      workspaceId: call.workspaceId,
      userId: call.userId,
      itemId: order.itemId,
      quantity: call.quantity ?? roundDecimal(order.quantity),
      scrapAllowance: roundDecimal(order.scrapAllowance),
      projectId: order.projectId,
      siteId: order.siteId,
      startDate: call.startDate ?? null,
      dueDate: call.dueDate ?? null,
      priority: order.priority,
      deadlineType: order.deadlineType,
      parentWorkOrderId: order.parentWorkOrderId,
      reference: order.reference,
      customerName: order.customerName,
      customerId: order.customerId,
      notes: order.notes,
      prepared: call.prepared,
    });
    const configuration = await configurationOf(
      context.tx,
      "work_order",
      order.id,
    );
    if (configuration) {
      await configureNewOrder(context, {
        orderId: created.id,
        configuration,
        userId: call.userId,
      });
    }
    return created;
  });
}

export type SeriesPlan = {
  quantity: string;
  startDate: string | null;
  dueDate: string | null;
};

/** The orders a total splits into; the last one takes what is left. */
export function planSeries(input: {
  total: string;
  size: string;
  firstDueDate?: string | null;
  everyDays: number;
  leadDays?: number;
}): SeriesPlan[] {
  const { total, size, firstDueDate, everyDays, leadDays } = input;
  if (compareDecimal(size, "0") <= 0 || compareDecimal(total, "0") <= 0) {
    throw new HTTPException(400, {
      message: "The total and the pieces per order must be more than 0",
    });
  }
  if (compareDecimal(divideDecimal(total, size, 6), String(MAX_SERIES)) > 0) {
    throw new HTTPException(422, {
      message: `A series makes at most ${MAX_SERIES} orders`,
    });
  }
  const plan: SeriesPlan[] = [];
  let left = addDecimal(total, "0");
  while (compareDecimal(left, "0") > 0) {
    const quantity =
      compareDecimal(left, size) < 0 ? left : addDecimal(size, "0");
    const dueDate = firstDueDate
      ? shiftDate(firstDueDate, plan.length * everyDays)
      : null;
    plan.push({
      quantity,
      dueDate,
      startDate:
        dueDate && leadDays !== undefined
          ? shiftDate(dueDate, -leadDays)
          : null,
    });
    left = addDecimal(left, multiplyDecimal(quantity, "-1"));
  }
  return plan;
}

/** All orders of a series, or none. */
export function createSeries(
  call: Omit<OrderCall, "orderId"> & {
    plan: readonly SeriesPlan[];
    order: Omit<
      Parameters<typeof createWorkOrder>[1],
      "workspaceId" | "userId" | "quantity" | "startDate" | "dueDate"
    >;
  },
): Promise<Created[]> {
  return creating(call, "order_series", async (context) => {
    const created: Created[] = [];
    for (const one of call.plan) {
      created.push(
        await createWorkOrder(context, {
          ...call.order,
          ...one,
          workspaceId: call.workspaceId,
          userId: call.userId,
        }),
      );
    }
    return created;
  });
}

/**
 * The parts an order needs that are made here, and how many are already on
 * orders made for it. Orders of hidden projects count; nothing names them.
 */
export async function madeParts(executor: Executor, order: WorkOrderRow) {
  const materials = await executor
    .select({
      itemId: workOrderMaterialTable.itemId,
      required: workOrderMaterialTable.requiredQuantity,
    })
    .from(workOrderMaterialTable)
    .innerJoin(itemTable, eq(itemTable.id, workOrderMaterialTable.itemId))
    .where(
      and(
        eq(workOrderMaterialTable.workOrderId, order.id),
        eq(itemTable.supply, "make"),
      ),
    );
  if (materials.length === 0) return [];
  const itemIds = [...new Set(materials.map((row) => row.itemId))];
  const [items, children] = await Promise.all([
    loadStockItems(executor, order.workspaceId, itemIds),
    executor
      .select({
        itemId: workOrderTable.itemId,
        quantity: workOrderTable.quantity,
      })
      .from(workOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(
        and(
          eq(workOrderTable.parentWorkOrderId, order.id),
          inArray(workOrderTable.itemId, itemIds),
          ne(workOrderTable.status, "cancelled"),
          isNull(taskTable.deletedAt),
          isNull(projectTable.deletedAt),
        ),
      ),
  ]);
  const total = (rows: readonly string[]) =>
    rows.reduce((sum, value) => addDecimal(sum, value), "0");
  return itemIds.flatMap((itemId) => {
    const item = items.get(itemId);
    if (!item) return [];
    const required = total(
      materials.flatMap((row) => (row.itemId === itemId ? row.required : [])),
    );
    const ordered = total(
      children.flatMap((row) => (row.itemId === itemId ? row.quantity : [])),
    );
    const missing = addDecimal(required, multiplyDecimal(ordered, "-1"));
    return [
      {
        item: {
          id: item.id,
          number: item.number,
          revision: item.revision,
          name: item.name,
          unit: item.unitCode,
        },
        required,
        ordered,
        missing: compareDecimal(missing, "0") > 0 ? missing : "0",
      },
    ];
  });
}
