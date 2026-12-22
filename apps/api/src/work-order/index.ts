import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  projectTable,
  taskTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import {
  hideStock,
  hidingStock,
  mayReadStock,
} from "../inventory/hidden-stock";
import { apiRouter, type BaseVariables } from "../openapi";
import {
  notHiddenProject,
  requestHiddenProjectIds,
} from "../project/visibility";
import { loadWorkspaceTask } from "../record-link/service";
import { trashTask } from "../trash/task-trash";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  projectsCappedAgainst,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import {
  copyMethodAgain,
  createSeries,
  creating,
  deleteOrder,
  duplicateOrder,
  madeParts,
  planSeries,
  updateOrder,
} from "./edit";
import {
  cancelOrder,
  checkOrder,
  closeOrder,
  completeOrder,
  pauseOrder,
  releaseOrder,
  releaseOrders,
  reopenOrder,
  resumeOrder,
} from "./lifecycle";
import {
  addOperation,
  removeOperation,
  sendBack,
  sortOperations,
  updateOperation,
} from "./operations";
import {
  listOrders,
  type OrderReader,
  type OrderSort,
  orderDetail,
  orderOfTask,
} from "./queries";
import { saveOrderMethod } from "./save-method";
import "./records";
import "./subscribers";
import {
  createReason,
  deleteReason,
  listReasons,
  updateReason,
} from "./reasons";
import {
  addOperationRoute,
  bulkReleaseRoute,
  cancelRoute,
  checkRoute,
  closeRoute,
  completeRoute,
  copyMethodRoute,
  createOrderRoute,
  createReasonRoute,
  createSeriesRoute,
  deleteOperationRoute,
  deleteReasonRoute,
  deleteRoute,
  duplicateRoute,
  getRoute,
  listRoute,
  madePartsRoute,
  pauseRoute,
  reasonsRoute,
  releaseRoute,
  reopenRoute,
  resumeRoute,
  reworkRoute,
  saveMethodRoute,
  settingsRoute,
  sortOperationsRoute,
  statusColumnsRoute,
  taskOrderRoute,
  updateOperationRoute,
  updateReasonRoute,
  updateRoute,
  updateSettingsRoute,
  updateStatusColumnsRoute,
} from "./routes";
import {
  assertOrderSite,
  createWorkOrder,
  loadWorkOrder,
  OPERATION_NOT_FOUND,
  prepareOrderTask,
  WORK_ORDER_NOT_FOUND,
} from "./service";
import {
  loadProductionSettings,
  readProductionSettings,
  readStatusColumns,
  saveProductionSettings,
  saveStatusColumns,
} from "./settings";

// Mounted at /production. Paths: /{workspaceId}/orders…,
// /{workspaceId}/operations… (editing), /{workspaceId}/settings,
// /{workspaceId}/reasons…. What each route (routes.ts) does.

type Variables = BaseVariables & { workspaceId: string };

/** Hidden here also: projects whose role for the caller reads no orders. */
async function reader(c: Context): Promise<OrderReader> {
  const [hidden, capped] = await Promise.all([
    requestHiddenProjectIds(c),
    projectsCappedAgainst(c, { work_order: ["read"] }),
  ]);
  return {
    workspaceId: c.get("workspaceId"),
    hiddenProjectIds: [...hidden, ...capped],
  };
}

async function detailOf(c: Context, orderId: string) {
  const [who, can] = await Promise.all([
    reader(c),
    workspacePermissionChecker(c),
  ]);
  return orderDetail({ ...who, can }, orderId);
}

const callOf = (c: Context, orderId: string) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
  orderId,
});

/** The order an operation of the request belongs to. */
async function operationCall(c: Context, operationId: string) {
  const [row] = await db
    .select({ orderId: workOrderOperationTable.workOrderId })
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.id, operationId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  return { ...callOf(c, row.orderId), operationId };
}

const inProject = (
  c: Context,
  projectId: string,
  task: "create" | "update" | "delete",
) =>
  assertProjectPermission(
    c,
    projectId,
    { work_order: [task === "delete" ? "update" : "create"], task: [task] },
    {
      notFound: "Project not found",
      forbidden: `Your role can't ${task} tasks in this project`,
    },
  );

/** The project a new order goes to, checked, with its card prepared. */
async function cardFor(
  c: Context,
  input: { projectId?: string; assigneeIds?: string[] },
) {
  const projectId =
    input.projectId ??
    (await loadProductionSettings(db, c.get("workspaceId"))).defaultProjectId;
  if (!projectId) {
    throw new HTTPException(422, {
      message:
        "Choose the project for this order, or a project for new orders in the Production settings",
    });
  }
  await inProject(c, projectId, "create");
  return {
    projectId,
    prepared: await prepareOrderTask(db, {
      projectId,
      userId: c.get("userId"),
      assigneeIds: input.assigneeIds,
    }),
  };
}

async function assertParent(c: Context, parentId: string | undefined) {
  if (!parentId) return;
  const parent = await loadWorkOrder(db, c.get("workspaceId"), parentId);
  await assertProjectPermission(
    c,
    parent.projectId,
    { work_order: ["create"] },
    {
      notFound: WORK_ORDER_NOT_FOUND,
      forbidden: `Your role can't add work orders to ${parent.number}`,
    },
  );
}

/** 404 unless the project is a live one of the workspace the caller sees. */
async function assertWorkspaceProject(c: Context, projectId: string) {
  const [row] = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, projectId),
        eq(projectTable.workspaceId, c.get("workspaceId")),
        isNull(projectTable.deletedAt),
        notHiddenProject(projectTable.id, await requestHiddenProjectIds(c)),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Project not found" });
}

const router = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { sort, limit, offset, ...filter } = c.req.valid("query");
    return c.json(
      await listOrders(await reader(c), filter, {
        sort: sort.replace("-", "") as OrderSort,
        desc: sort.startsWith("-"),
        limit,
        offset,
      }),
      200,
    );
  })
  .openapi(createOrderRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { idempotencyKey, ...body } = c.req.valid("json");
    const userId = c.get("userId");
    await assertParent(c, body.parentWorkOrderId);
    let card: Awaited<ReturnType<typeof cardFor>> | undefined;
    if (body.taskId) {
      const task = await loadWorkspaceTask(db, workspaceId, body.taskId);
      if (!task) throw new HTTPException(404, { message: "Task not found" });
      await inProject(c, task.projectId, "update");
    } else {
      card = await cardFor(c, body);
    }
    const order = await creating(
      { workspaceId, userId, idempotencyKey },
      "order_create",
      (context) =>
        createWorkOrder(context, { ...body, ...card, workspaceId, userId }),
    );
    return c.json(order, 200);
  })
  .openapi(createSeriesRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const {
      idempotencyKey,
      total,
      size,
      firstDueDate,
      everyDays,
      leadDays,
      ...order
    } = c.req.valid("json");
    const plan = planSeries({ total, size, firstDueDate, everyDays, leadDays });
    const card = await cardFor(c, order);
    const orders = await createSeries({
      workspaceId,
      userId: c.get("userId"),
      idempotencyKey,
      plan,
      order: { ...order, ...card },
    });
    return c.json({ orders }, 200);
  })
  .openapi(bulkReleaseRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { orderIds, acknowledgedWarnings } = c.req.valid("json");
    const ids = [...new Set(orderIds)];
    const [hidden, capped] = await Promise.all([
      requestHiddenProjectIds(c),
      projectsCappedAgainst(c, { work_order: ["release"] }),
    ]);
    const rows = await db
      .select({
        id: workOrderTable.id,
        number: workOrderTable.number,
        projectId: taskTable.projectId,
      })
      .from(workOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .where(
        and(
          inArray(workOrderTable.id, ids),
          eq(workOrderTable.workspaceId, workspaceId),
          notHiddenProject(taskTable.projectId, hidden),
        ),
      );
    const visible = new Map(rows.map((row) => [row.id, row]));
    const results = await releaseOrders(
      { workspaceId, userId: c.get("userId"), acknowledgedWarnings },
      ids.map((id) => {
        const order = visible.get(id);
        if (!order) return { id, number: null, refused: WORK_ORDER_NOT_FOUND };
        return {
          id,
          number: order.number,
          refused: capped.includes(order.projectId)
            ? "Your role can't release orders in this project"
            : null,
        };
      }),
    );
    const readsStock = await mayReadStock(c);
    return c.json(
      {
        results: results.map(({ problems, ...result }) => ({
          ...result,
          problems: readsStock ? problems : hideStock(problems),
        })),
      },
      200,
    );
  })
  .openapi(taskOrderRoute, async (c) => {
    const order = await orderOfTask(
      await reader(c),
      c.req.valid("param").taskId,
    );
    return c.json({ order }, 200);
  })
  .openapi(getRoute, async (c) =>
    c.json(await detailOf(c, c.req.valid("param").orderId), 200),
  )
  .openapi(updateRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await updateOrder({ ...callOf(c, orderId), patch: c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const withTask = c.req.valid("query").task === "trash";
    if (withTask) {
      const order = await loadWorkOrder(db, workspaceId, orderId);
      await inProject(c, order.projectId, "delete");
    }
    const { taskId } = await deleteOrder(callOf(c, orderId));
    if (withTask) await trashTask(taskId, c.get("userId"));
    return c.body(null, 204);
  })
  .openapi(checkRoute, async (c) => {
    const { problems } = await checkOrder(
      c.req.valid("param"),
      c.req.valid("query"),
    );
    return c.json(
      { problems: (await mayReadStock(c)) ? problems : hideStock(problems) },
      200,
    );
  })
  .openapi(madePartsRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const order = await loadWorkOrder(db, workspaceId, orderId);
    return c.json({ parts: await madeParts(db, order) }, 200);
  })
  .openapi(duplicateRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const order = await loadWorkOrder(db, workspaceId, orderId);
    const copy = await duplicateOrder({
      ...callOf(c, orderId),
      ...c.req.valid("json"),
      order,
      prepared: (await cardFor(c, { projectId: order.projectId })).prepared,
    });
    return c.json(copy, 200);
  })
  .openapi(copyMethodRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await copyMethodAgain(callOf(c, orderId));
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(saveMethodRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    const saved = await saveOrderMethod({
      ...callOf(c, orderId),
      acknowledgedWarnings: c.req.valid("json").acknowledgedWarnings,
      hiddenProjectIds: await requestHiddenProjectIds(c),
    });
    return c.json(saved, 200);
  })
  .openapi(releaseRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await hidingStock(c, () =>
      releaseOrder({ ...callOf(c, orderId), ...c.req.valid("json") }),
    );
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(pauseRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await pauseOrder({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(resumeRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await resumeOrder({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(completeRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    const body = c.req.valid("json");
    if (
      body.overrideReason &&
      !(await hasWorkspacePermission(c, { work_order: ["update"] }))
    ) {
      throw new HTTPException(403, {
        message: "Your role can't complete an order with unfinished checks",
      });
    }
    await hidingStock(c, () =>
      completeOrder({ ...callOf(c, orderId), ...body }),
    );
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await reopenOrder({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(closeRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await closeOrder({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(cancelRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await cancelOrder({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(addOperationRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    const operation = await addOperation({
      ...callOf(c, orderId),
      hiddenProjectIds: await requestHiddenProjectIds(c),
      operation: c.req.valid("json"),
    });
    return c.json(operation, 201);
  })
  .openapi(sortOperationsRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await sortOperations({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(updateOperationRoute, async (c) => {
    const call = await operationCall(c, c.req.valid("param").operationId);
    await updateOperation({
      ...call,
      hiddenProjectIds: await requestHiddenProjectIds(c),
      patch: c.req.valid("json"),
    });
    return c.json(await detailOf(c, call.orderId), 200);
  })
  .openapi(deleteOperationRoute, async (c) => {
    const call = await operationCall(c, c.req.valid("param").operationId);
    await removeOperation(call);
    return c.json(await detailOf(c, call.orderId), 200);
  })
  .openapi(reworkRoute, async (c) => {
    const call = await operationCall(c, c.req.valid("param").operationId);
    const operation = await sendBack({ ...call, ...c.req.valid("json") });
    return c.json(operation, 201);
  })
  .openapi(settingsRoute, async (c) => {
    const { workspaceId, hiddenProjectIds } = await reader(c);
    return c.json(
      await readProductionSettings(workspaceId, hiddenProjectIds),
      200,
    );
  })
  .openapi(updateSettingsRoute, async (c) => {
    const { workspaceId, hiddenProjectIds } = await reader(c);
    const patch = c.req.valid("json");
    if (patch.defaultProjectId) {
      await assertWorkspaceProject(c, patch.defaultProjectId);
    }
    if (patch.defaultSiteId) {
      await assertOrderSite(db, workspaceId, patch.defaultSiteId);
    }
    await saveProductionSettings({
      workspaceId,
      userId: c.get("userId"),
      patch,
    });
    return c.json(
      await readProductionSettings(workspaceId, hiddenProjectIds),
      200,
    );
  })
  .openapi(statusColumnsRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    await assertWorkspaceProject(c, projectId);
    return c.json(await readStatusColumns(projectId), 200);
  })
  .openapi(updateStatusColumnsRoute, async (c) => {
    const { workspaceId, projectId } = c.req.valid("param");
    await assertWorkspaceProject(c, projectId);
    await assertProjectPermission(
      c,
      projectId,
      { workspace: ["manage_settings"] },
      {
        notFound: "Project not found",
        forbidden: "Your role can't change the settings of this project",
      },
    );
    await saveStatusColumns({
      workspaceId,
      projectId,
      userId: c.get("userId"),
      columns: c.req.valid("json").columns,
    });
    return c.json(await readStatusColumns(projectId), 200);
  })
  .openapi(reasonsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { kind } = c.req.valid("query");
    return c.json({ reasons: await listReasons(workspaceId, kind) }, 200);
  })
  .openapi(createReasonRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await createReason({ workspaceId, ...c.req.valid("json") }),
      201,
    );
  })
  .openapi(updateReasonRoute, async (c) =>
    c.json(
      await updateReason({
        ...c.req.valid("param"),
        patch: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(deleteReasonRoute, async (c) => {
    await deleteReason(c.req.valid("param"));
    return c.body(null, 204);
  });

export default router;
