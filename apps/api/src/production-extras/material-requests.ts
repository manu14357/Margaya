import { compareDecimal, isDecimalString, roundDecimal } from "@margaya/apps";
import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryLocationTable,
  itemTable,
  type MaterialRequestStatus,
  materialRequestTable,
  projectTable,
  registerItemTable,
  taskTable,
  unitTable,
  userTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { type Executor, loadBins, loadStockItems } from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import { createDraftIn } from "../inventory-document/drafts";
import { postLocked } from "../inventory-document/post";
import type { LotQuantity } from "../lot/service";
import { takeNextNumber } from "../production/platform";
import {
  MATERIAL_REQUEST_EVENTS,
  MATERIAL_REQUEST_RECORD_TYPE,
  type ProductionRecordEvent,
} from "../production/types";
import { notHiddenProject } from "../project/visibility";
import { assertQuantityFitsItem } from "../unit/service";
import type { PostingContext } from "../utils/posting";
import { lockOperation } from "../work-order/service";

// The floor asks the warehouse for material; the warehouse brings it
// to the line with an ordinary transfer, posted in the same step that marks
// the request delivered. Quantities and items only, never a value.

export const MAX_OPEN_REQUESTS = 500;

const bad = (message: string): never => {
  throw new HTTPException(400, { message });
};
const conflict = (message: string): never => {
  throw new HTTPException(409, { message });
};
const NOT_FOUND = "Material request not found";

function tell(
  context: PostingContext,
  name: (typeof MATERIAL_REQUEST_EVENTS)[keyof typeof MATERIAL_REQUEST_EVENTS],
  request: { id: string; workspaceId: string; number: string },
  status: MaterialRequestStatus,
  userId: string,
  projectId: string | null,
) {
  const event: ProductionRecordEvent = {
    workspaceId: request.workspaceId,
    recordId: request.id,
    number: request.number,
    status,
    userId,
    projectIds: projectId ? [projectId] : [],
  };
  context.afterCommit(() => publishEvent(name, event));
}

/** The staging bin of a work center at a site, if it has one. */
async function stagingBin(
  executor: Executor,
  input: { workspaceId: string; siteId: string; workCenterId: string | null },
): Promise<string | null> {
  if (!input.workCenterId) return null;
  const [row] = await executor
    .select({ binId: inventoryLocationTable.registerItemId })
    .from(inventoryLocationTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLocationTable.registerItemId),
    )
    .where(
      and(
        eq(inventoryLocationTable.workspaceId, input.workspaceId),
        eq(inventoryLocationTable.siteId, input.siteId),
        eq(inventoryLocationTable.workCenterId, input.workCenterId),
        eq(inventoryLocationTable.active, true),
      ),
    )
    .orderBy(asc(registerItemTable.code))
    .limit(1);
  return row?.binId ?? null;
}

/** Asks for material at an operation. The route checked work_order:report. */
export async function requestMaterial(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    operationId: string;
    itemId: string;
    quantity: string;
    toBinId?: string | null;
    note?: string | null;
  },
): Promise<{ id: string; number: string }> {
  const { tx } = context;
  if (
    !isDecimalString(input.quantity) ||
    compareDecimal(input.quantity, "0") <= 0
  ) {
    bad("quantity: a number above zero");
  }
  if (!(await isInventoryAppOn(input.workspaceId))) {
    throw new HTTPException(422, {
      message: "Material requests need the Inventory app.",
    });
  }
  const { order, operation } = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  if (!order.siteId) {
    throw new HTTPException(422, {
      message: "This order has no site to bring material to.",
    });
  }
  if (!["released", "in_progress", "paused"].includes(order.status)) {
    conflict("This order is not on the floor.");
  }
  const item = (
    await loadStockItems(tx, input.workspaceId, [input.itemId])
  ).get(input.itemId);
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  if (item.tracking === "none") bad("This item is not kept in stock.");
  assertQuantityFitsItem(input.quantity, item);
  if (input.toBinId) {
    const bin = (await loadBins(tx, input.workspaceId, [input.toBinId])).get(
      input.toBinId,
    );
    if (!bin || bin.siteId !== order.siteId || !bin.active)
      bad("toBinId: stock location not found");
  }
  const open = await tx
    .select({ id: materialRequestTable.id })
    .from(materialRequestTable)
    .where(
      and(
        eq(materialRequestTable.workspaceId, input.workspaceId),
        eq(materialRequestTable.status, "open"),
      ),
    )
    .limit(MAX_OPEN_REQUESTS);
  if (open.length >= MAX_OPEN_REQUESTS) {
    conflict(
      "The warehouse has too many open requests. Deliver or cancel some first.",
    );
  }
  const number = await takeNextNumber(tx, {
    workspaceId: input.workspaceId,
    sequenceKey: MATERIAL_REQUEST_RECORD_TYPE,
  });
  const [row] = await tx
    .insert(materialRequestTable)
    .values({
      workspaceId: input.workspaceId,
      number,
      workOrderId: order.id,
      operationId: operation.id,
      workCenterId: operation.workCenterId,
      siteId: order.siteId,
      itemId: item.id,
      quantity: input.quantity,
      toBinId:
        input.toBinId ??
        (await stagingBin(tx, {
          workspaceId: input.workspaceId,
          siteId: order.siteId,
          workCenterId: operation.workCenterId,
        })),
      note: input.note?.trim() || null,
      requestedBy: input.userId,
    })
    .returning();
  if (!row) throw new HTTPException(500, { message: "Not saved" });
  tell(
    context,
    MATERIAL_REQUEST_EVENTS.created,
    row,
    "open",
    input.userId,
    order.projectId,
  );
  return { id: row.id, number };
}

async function lockRequest(
  context: PostingContext,
  workspaceId: string,
  requestId: string,
) {
  const [row] = await context.tx
    .select({
      request: materialRequestTable,
      projectId: taskTable.projectId,
      taskId: taskTable.id,
    })
    .from(materialRequestTable)
    .leftJoin(
      workOrderTable,
      eq(workOrderTable.id, materialRequestTable.workOrderId),
    )
    .leftJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(materialRequestTable.id, requestId),
        eq(materialRequestTable.workspaceId, workspaceId),
      ),
    )
    .for("update", { of: materialRequestTable });
  if (!row) throw new HTTPException(404, { message: NOT_FOUND });
  return row;
}

/**
 * Brings the material to the line: one transfer from `fromBinId`, posted now.
 * The route checked stock:move.
 */
export async function deliverRequest(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    requestId: string;
    fromBinId: string | null;
    toBinId?: string | null;
    quantity?: string;
    lots?: readonly LotQuantity[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ documentId: string; number: string }> {
  const { request, projectId, taskId } = await lockRequest(
    context,
    input.workspaceId,
    input.requestId,
  );
  if (request.status !== "open") conflict("This request is already handled.");
  const quantity = input.quantity ?? request.quantity;
  if (!isDecimalString(quantity) || compareDecimal(quantity, "0") <= 0) {
    bad("quantity: a number above zero");
  }
  const toBinId = input.toBinId ?? request.toBinId;
  if (!toBinId) bad("toBinId: say where at the line it goes");
  if (toBinId === input.fromBinId)
    bad("fromBinId: the material is already there");
  const created = await createDraftIn(context, {
    workspaceId: input.workspaceId,
    userId: input.userId,
    kind: "transfer",
    siteId: request.siteId,
    purpose: "picking",
    taskId: taskId ?? null,
    reference: request.number,
    lines: [
      {
        itemId: request.itemId,
        quantity,
        fromBinId: input.fromBinId,
        toBinId,
        lots: input.lots,
        note: request.note,
      },
    ],
  });
  const ref = await postLocked(context, {
    ...created,
    userId: input.userId,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
  await context.tx
    .update(materialRequestTable)
    .set({
      status: "delivered",
      handledBy: input.userId,
      handledAt: new Date(),
      documentId: ref.documentId,
      deliveredQuantity: quantity,
      toBinId,
    })
    .where(eq(materialRequestTable.id, request.id));
  tell(
    context,
    MATERIAL_REQUEST_EVENTS.delivered,
    request,
    "delivered",
    input.userId,
    projectId,
  );
  return ref;
}

/** Closes a request without delivering it. The asker or the warehouse. */
export async function cancelRequest(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    requestId: string;
    reason?: string | null;
    /** stock:move: the warehouse may close anyone's request. */
    mayHandle: boolean;
  },
): Promise<void> {
  const { request, projectId } = await lockRequest(
    context,
    input.workspaceId,
    input.requestId,
  );
  if (request.status !== "open") conflict("This request is already handled.");
  if (!input.mayHandle && request.requestedBy !== input.userId) {
    throw new HTTPException(403, {
      message: "Only who asked, or someone with stock:move, cancels a request",
    });
  }
  await context.tx
    .update(materialRequestTable)
    .set({
      status: "cancelled",
      handledBy: input.userId,
      handledAt: new Date(),
      cancelReason: input.reason?.trim() || null,
    })
    .where(eq(materialRequestTable.id, request.id));
  tell(
    context,
    MATERIAL_REQUEST_EVENTS.cancelled,
    request,
    "cancelled",
    input.userId,
    projectId,
  );
}

/**
 * The warehouse's queue and the floor's view. A request of an order in a
 * hidden project is left out.
 */
export async function listRequests(
  executor: Executor,
  reader: { workspaceId: string; hiddenProjectIds: readonly string[] },
  filter: {
    status?: MaterialRequestStatus;
    workOrderId?: string;
    operationId?: string;
  },
) {
  const requester = sql<
    string | null
  >`(select ${userTable.name} from ${userTable} where ${userTable.id} = ${materialRequestTable.requestedBy})`;
  const rows = await executor
    .select({
      id: materialRequestTable.id,
      number: materialRequestTable.number,
      status: materialRequestTable.status,
      quantity: materialRequestTable.quantity,
      deliveredQuantity: materialRequestTable.deliveredQuantity,
      note: materialRequestTable.note,
      cancelReason: materialRequestTable.cancelReason,
      requestedAt: materialRequestTable.requestedAt,
      requestedBy: materialRequestTable.requestedBy,
      requestedByName: requester,
      handledAt: materialRequestTable.handledAt,
      siteId: materialRequestTable.siteId,
      toBinId: materialRequestTable.toBinId,
      toBinCode: registerItemTable.code,
      documentId: materialRequestTable.documentId,
      item: {
        id: itemTable.id,
        number: itemTable.number,
        name: itemTable.name,
        unit: unitTable.code,
        tracking: itemTable.tracking,
      },
      workOrderId: workOrderTable.id,
      workOrderNumber: workOrderTable.number,
      operationId: materialRequestTable.operationId,
      operationName: workOrderOperationTable.name,
      workCenterName: workCenterTable.name,
    })
    .from(materialRequestTable)
    .innerJoin(itemTable, eq(itemTable.id, materialRequestTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, materialRequestTable.toBinId),
    )
    .leftJoin(
      workOrderTable,
      eq(workOrderTable.id, materialRequestTable.workOrderId),
    )
    .leftJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .leftJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, materialRequestTable.operationId),
    )
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, materialRequestTable.workCenterId),
    )
    .where(
      and(
        eq(materialRequestTable.workspaceId, reader.workspaceId),
        filter.status
          ? eq(materialRequestTable.status, filter.status)
          : undefined,
        filter.workOrderId
          ? eq(materialRequestTable.workOrderId, filter.workOrderId)
          : undefined,
        filter.operationId
          ? eq(materialRequestTable.operationId, filter.operationId)
          : undefined,
        or(
          isNull(materialRequestTable.workOrderId),
          and(
            isNull(taskTable.deletedAt),
            isNull(projectTable.deletedAt),
            notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
          ),
        ),
      ),
    )
    .orderBy(
      sql`case ${materialRequestTable.status} when 'open' then 0 else 1 end`,
      filter.status === "open"
        ? asc(materialRequestTable.requestedAt)
        : desc(materialRequestTable.requestedAt),
    )
    .limit(MAX_OPEN_REQUESTS);
  return rows.map((row) => ({
    ...row,
    quantity: roundDecimal(row.quantity),
    deliveredQuantity: row.deliveredQuantity
      ? roundDecimal(row.deliveredQuantity)
      : null,
    requestedAt: row.requestedAt.toISOString(),
    handledAt: row.handledAt?.toISOString() ?? null,
  }));
}
