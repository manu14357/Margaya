import { and, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  lotTable,
  materialRequestTable,
  operationBatchMemberTable,
  taskTable,
  workOrderOperationTable,
  workOrderOutsideTable,
  workOrderTable,
} from "../database/schema";
import { hidingStock } from "../inventory/hidden-stock";
import { reworksForOperation } from "../item-method/rework";
import { apiRouter, type BaseVariables } from "../openapi";
import { cancelOutside, sendOutside } from "../outside-work/service";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { requestHiddenProjectIds } from "../project/visibility";
import { type PostingContext, withSafePosting } from "../utils/posting";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { acceptNewerInstruction } from "../work-instruction/sync";
import { sendBack } from "../work-order/operations";
import { OPERATION_NOT_FOUND } from "../work-order/service";
import { timeAnalysis } from "./analysis";
import {
  cancelBatch,
  createBatch,
  finishBatch,
  listBatches,
  startBatch,
} from "./batches";
import { operationExtras, orderExtras } from "./extras";
import {
  cancelRequest,
  deliverRequest,
  listRequests,
  requestMaterial,
} from "./material-requests";
import {
  acceptInstructionRoute,
  applyReworkRoute,
  cancelBatchRoute,
  cancelOutsideRoute,
  cancelRequestRoute,
  convertUnitRoute,
  createBatchRoute,
  createRequestRoute,
  deliverRequestRoute,
  finishBatchRoute,
  listBatchesRoute,
  listRequestsRoute,
  operationExtrasRoute,
  orderExtrasRoute,
  reversePartScrapRoute,
  scrapPartsRoute,
  sendOutsideRoute,
  startBatchRoute,
  timeAnalysisRoute,
} from "./routes";
import { convertUnit, reversePartScrap, scrapParts } from "./units";

// Mounted on the floor router at /production.

const NOT_FOUND = "Not found";

async function post<Result>(
  c: Context,
  scope: string,
  workspaceId: string,
  recordId: string,
  run: (context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await hidingStock(c, () =>
    withSafePosting(
      {
        workspaceId,
        userId: c.get("userId") as string,
        scope: `production.${scope}`,
        recordType: WORK_ORDER_RECORD_TYPE,
        recordId,
        lock: async () => true,
      },
      (_, context) => run(context),
    ),
  );
  return result;
}

const userOf = (c: Context) => c.get("userId") as string;

async function readerOf(c: Context, workspaceId: string) {
  return { workspaceId, hiddenProjectIds: await requestHiddenProjectIds(c) };
}

type Right = Parameters<typeof hasWorkspacePermission>[1];

/**
 * A project role can hold less than the workspace role. The route's guard
 * ran before the projects were known, so the right is asked again in them.
 */
async function assertMayInProjects(
  c: Context,
  projectIds: readonly string[],
  right: Right,
) {
  c.set("projectIds", [...new Set(projectIds)]);
  if (!(await hasWorkspacePermission(c, right))) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
}

/**
 * 404 unless every operation is in the workspace and a project the caller
 * sees; 403 when a project role withholds the right there.
 */
async function assertMayActOn(
  c: Context,
  workspaceId: string,
  ids: readonly string[],
  right: Right,
) {
  if (ids.length === 0) return;
  const hidden = new Set(await requestHiddenProjectIds(c));
  const rows = await db
    .select({ id: workOrderOperationTable.id, projectId: taskTable.projectId })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        inArray(workOrderOperationTable.id, [...ids]),
        eq(workOrderOperationTable.workspaceId, workspaceId),
      ),
    );
  if (
    rows.length !== new Set(ids).size ||
    rows.some((row) => hidden.has(row.projectId))
  ) {
    throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  }
  await assertMayInProjects(
    c,
    rows.map((row) => row.projectId),
    right,
  );
}

/** A batch with an order the caller can't see answers 404. */
async function assertMayRunBatch(
  c: Context,
  workspaceId: string,
  batchId: string,
  right: Right,
) {
  const members = await db
    .select({ operationId: operationBatchMemberTable.operationId })
    .from(operationBatchMemberTable)
    .where(
      and(
        eq(operationBatchMemberTable.batchId, batchId),
        eq(operationBatchMemberTable.workspaceId, workspaceId),
      ),
    );
  if (members.length === 0)
    throw new HTTPException(404, { message: "Batch not found" });
  await assertMayActOn(
    c,
    workspaceId,
    members.map((m) => m.operationId),
    right,
  );
}

const ok = { ok: true as const };

type Variables = BaseVariables & { projectIds?: string[] };

const router = apiRouter<Variables>()
  .openapi(operationExtrasRoute, async (c) => {
    const { operationId } = c.req.valid("param");
    return c.json(await operationExtras(operationId), 200);
  })
  .openapi(orderExtrasRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    return c.json(await orderExtras(orderId), 200);
  })
  .openapi(acceptInstructionRoute, async (c) => {
    const { workspaceId, operationId } = c.req.valid("param");
    return c.json(
      await post(c, "instruction_accept", workspaceId, operationId, (context) =>
        acceptNewerInstruction(context, {
          workspaceId,
          operationId,
          userId: userOf(c),
        }),
      ),
      200,
    );
  })
  .openapi(applyReworkRoute, async (c) => {
    const { workspaceId, operationId, reworkId } = c.req.valid("param");
    const [row] = await db
      .select({
        orderId: workOrderOperationTable.workOrderId,
        methodId: workOrderTable.methodId,
        methodOperationId: workOrderOperationTable.methodOperationId,
      })
      .from(workOrderOperationTable)
      .innerJoin(
        workOrderTable,
        eq(workOrderTable.id, workOrderOperationTable.workOrderId),
      )
      .where(eq(workOrderOperationTable.id, operationId))
      .limit(1);
    if (!row) throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
    const routing = (await reworksForOperation(db, row)).find(
      (one) => one.id === reworkId,
    );
    if (!routing)
      throw new HTTPException(404, { message: "Rework routing not found" });
    const body = c.req.valid("json");
    const done = await sendBack({
      workspaceId,
      userId: userOf(c),
      orderId: row.orderId,
      operationId,
      quantity: body.quantity,
      reasonId: body.reasonId ?? null,
      note: body.note ?? null,
      routing: { name: routing.name, operations: routing.operations },
    });
    return c.json({ id: done.id }, 200);
  })
  .openapi(sendOutsideRoute, async (c) => {
    const { workspaceId, operationId } = c.req.valid("param");
    return c.json(
      await post(c, "outside_send", workspaceId, operationId, (context) =>
        sendOutside(context, {
          workspaceId,
          userId: userOf(c),
          operationId,
          ...c.req.valid("json"),
        }),
      ),
      200,
    );
  })
  .openapi(cancelOutsideRoute, async (c) => {
    const { workspaceId, operationId } = c.req.valid("param");
    await post(
      c,
      "outside_cancel",
      workspaceId,
      operationId,
      async (context) => {
        const [found] = await context.tx
          .select({ id: workOrderOutsideTable.id })
          .from(workOrderOutsideTable)
          .where(eq(workOrderOutsideTable.operationId, operationId))
          .limit(1);
        if (!found)
          throw new HTTPException(404, {
            message: "This operation is not out",
          });
        await cancelOutside(context, {
          workspaceId,
          userId: userOf(c),
          outsideId: found.id,
        });
      },
    );
    return c.json(ok, 200);
  })
  .openapi(listBatchesRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      {
        batches: await listBatches(
          db,
          await readerOf(c, workspaceId),
          c.req.valid("query"),
        ),
      },
      200,
    );
  })
  .openapi(createBatchRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    await assertMayActOn(c, workspaceId, body.operationIds, {
      work_order: ["update"],
    });
    return c.json(
      await post(c, "batch_create", workspaceId, workspaceId, (context) =>
        createBatch(context, { workspaceId, userId: userOf(c), ...body }),
      ),
      200,
    );
  })
  .openapi(startBatchRoute, async (c) => {
    const { workspaceId, batchId } = c.req.valid("param");
    await assertMayRunBatch(c, workspaceId, batchId, {
      work_order: ["report"],
    });
    await post(c, "batch_start", workspaceId, batchId, (context) =>
      startBatch(context, {
        workspaceId,
        userId: userOf(c),
        batchId,
        ...c.req.valid("json"),
      }),
    );
    return c.json(ok, 200);
  })
  .openapi(finishBatchRoute, async (c) => {
    const { workspaceId, batchId } = c.req.valid("param");
    await assertMayRunBatch(c, workspaceId, batchId, {
      work_order: ["report"],
    });
    await post(c, "batch_finish", workspaceId, batchId, (context) =>
      finishBatch(context, {
        workspaceId,
        userId: userOf(c),
        batchId,
        ...c.req.valid("json"),
      }),
    );
    return c.json(ok, 200);
  })
  .openapi(cancelBatchRoute, async (c) => {
    const { workspaceId, batchId } = c.req.valid("param");
    await assertMayRunBatch(c, workspaceId, batchId, {
      work_order: ["update"],
    });
    await post(c, "batch_cancel", workspaceId, batchId, (context) =>
      cancelBatch(context, { workspaceId, userId: userOf(c), batchId }),
    );
    return c.json(ok, 200);
  })
  .openapi(listRequestsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const [floor, warehouse] = await Promise.all([
      hasWorkspacePermission(c, { work_order: ["read"] }),
      hasWorkspacePermission(c, { stock: ["read"] }),
    ]);
    if (!floor && !warehouse) {
      throw new HTTPException(403, {
        message: "Missing work_order:read or stock:read",
      });
    }
    return c.json(
      {
        requests: await listRequests(
          db,
          await readerOf(c, workspaceId),
          c.req.valid("query"),
        ),
      },
      200,
    );
  })
  .openapi(createRequestRoute, async (c) => {
    const { workspaceId, operationId } = c.req.valid("param");
    return c.json(
      await post(c, "material_request", workspaceId, operationId, (context) =>
        requestMaterial(context, {
          workspaceId,
          userId: userOf(c),
          operationId,
          ...c.req.valid("json"),
        }),
      ),
      200,
    );
  })
  .openapi(deliverRequestRoute, async (c) => {
    const { workspaceId, requestId } = c.req.valid("param");
    const projectId = await assertSeesRequest(c, workspaceId, requestId);
    if (projectId) {
      await assertMayInProjects(c, [projectId], { stock: ["move"] });
    }
    return c.json(
      await post(c, "material_deliver", workspaceId, requestId, (context) =>
        deliverRequest(context, {
          workspaceId,
          userId: userOf(c),
          requestId,
          ...c.req.valid("json"),
        }),
      ),
      200,
    );
  })
  .openapi(cancelRequestRoute, async (c) => {
    const { workspaceId, requestId } = c.req.valid("param");
    const rights = () =>
      Promise.all([
        hasWorkspacePermission(c, { work_order: ["report"] }),
        hasWorkspacePermission(c, { stock: ["move"] }),
      ]);
    const missing = () =>
      new HTTPException(403, {
        message: "Missing work_order:report or stock:move",
      });
    let [report, move] = await rights();
    if (!report && !move) throw missing();
    const projectId = await assertSeesRequest(c, workspaceId, requestId);
    if (projectId) {
      // Again with the project's role, which can hold less.
      c.set("projectIds", [projectId]);
      [report, move] = await rights();
      if (!report && !move) throw missing();
    }
    await post(c, "material_cancel", workspaceId, requestId, (context) =>
      cancelRequest(context, {
        workspaceId,
        userId: userOf(c),
        requestId,
        reason: c.req.valid("json").reason,
        mayHandle: move,
      }),
    );
    return c.json(ok, 200);
  })
  .openapi(scrapPartsRoute, async (c) => {
    const { workspaceId, operationId } = c.req.valid("param");
    return c.json(
      await post(c, "part_scrap", workspaceId, operationId, (context) =>
        scrapParts(context, {
          workspaceId,
          userId: userOf(c),
          operationId,
          ...c.req.valid("json"),
        }),
      ),
      200,
    );
  })
  .openapi(reversePartScrapRoute, async (c) => {
    const { workspaceId, orderId, scrapId } = c.req.valid("param");
    await post(c, "part_scrap_reverse", workspaceId, orderId, (context) =>
      reversePartScrap(context, {
        workspaceId,
        userId: userOf(c),
        orderId,
        scrapId,
      }),
    );
    return c.json(ok, 200);
  })
  .openapi(convertUnitRoute, async (c) => {
    const { workspaceId, lotId } = c.req.valid("param");
    const [lot] = await db
      .select({ projectId: taskTable.projectId })
      .from(lotTable)
      .leftJoin(workOrderTable, eq(workOrderTable.id, lotTable.workOrderId))
      .leftJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .where(and(eq(lotTable.id, lotId), eq(lotTable.workspaceId, workspaceId)))
      .limit(1);
    const hidden = await requestHiddenProjectIds(c);
    if (!lot || (lot.projectId && hidden.includes(lot.projectId))) {
      throw new HTTPException(404, { message: "Unit not found" });
    }
    if (lot.projectId) {
      await assertMayInProjects(c, [lot.projectId], {
        work_order: ["update"],
        stock: ["adjust"],
      });
    }
    const result = await post(
      c,
      "unit_convert",
      workspaceId,
      lotId,
      (context) =>
        convertUnit(context, {
          workspaceId,
          userId: userOf(c),
          lotId,
          ...c.req.valid("json"),
        }),
    );
    return c.json(result, 200);
  })
  .openapi(timeAnalysisRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await timeAnalysis(
        db,
        await readerOf(c, workspaceId),
        c.req.valid("query"),
      ),
      200,
    );
  });

/** A request of an order in a hidden project answers 404. */
async function assertSeesRequest(
  c: Context,
  workspaceId: string,
  requestId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ projectId: taskTable.projectId })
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
    .limit(1);
  const hidden = await requestHiddenProjectIds(c);
  if (!row || (row.projectId && hidden.includes(row.projectId))) {
    throw new HTTPException(404, { message: NOT_FOUND });
  }
  return row.projectId;
}

export default router;
