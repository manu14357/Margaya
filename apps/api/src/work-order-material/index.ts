import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { hidingStock, mayReadStock } from "../inventory/hidden-stock";
import { apiRouter, type BaseVariables } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { allowedOrigins } from "../scan/resolve";
import { workspaceToday } from "../utils/timezone";
import { loadWorkOrder } from "../work-order/service";
import { assertMovable } from "./common";
import {
  addMaterial,
  onWorkOrder,
  removeMaterial,
  updateMaterial,
} from "./edit";
import { type MaterialMoveLine, moveMaterial } from "./moves";
import { createPickingList } from "./picking";
import { demandOf, itemDemand, orderMaterials, orderOutput } from "./queries";
import {
  addMaterialRoute,
  demandRoute,
  issueRoute,
  itemDemandRoute,
  materialsRoute,
  outputRoute,
  pickingRoute,
  receiveRoute,
  removeMaterialRoute,
  returnRoute,
  scanRoute,
  undoIssueRoute,
  updateMaterialRoute,
} from "./routes";
import { scanMaterial } from "./scan";
import { receiveOutput } from "./service";
import { undoOwnIssue } from "./undo";

// Mounted at /production. Paths: /{workspaceId}/orders/{orderId}/materials…,
// /{workspaceId}/orders/{orderId}/output…, /{workspaceId}/demand….

const callOf = (
  c: Context,
  { workspaceId, orderId }: { workspaceId: string; orderId: string },
) => ({ workspaceId, orderId, userId: c.get("userId") as string });

type Move = {
  lines: MaterialMoveLine[];
  postingDate?: string;
  acknowledgedWarnings?: string[];
  idempotencyKey?: string;
};

function move(
  call: ReturnType<typeof callOf>,
  direction: "out" | "in",
  body: Move,
) {
  return onWorkOrder(
    { ...call, idempotencyKey: body.idempotencyKey },
    direction === "out" ? "material_issue" : "material_return",
    async (order, context) => {
      assertMovable(order);
      const moved = await moveMaterial(context, {
        order,
        userId: call.userId,
        direction,
        lines: body.lines,
        postingDate:
          body.postingDate ??
          (await workspaceToday(call.workspaceId, context.tx)),
        acknowledgedWarnings: body.acknowledgedWarnings,
      });
      if (!moved) throw new HTTPException(400, { message: "lines: empty" });
      return moved;
    },
  );
}

const router = apiRouter<BaseVariables>()
  .openapi(materialsRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const order = await loadWorkOrder(db, workspaceId, orderId);
    return c.json(
      await orderMaterials(
        db,
        order,
        await mayReadStock(c),
        c.get("userId") as string,
      ),
      200,
    );
  })
  .openapi(addMaterialRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    return c.json(await addMaterial({ ...call, ...c.req.valid("json") }), 201);
  })
  // Before the routes with {materialId}: "scan" is not a material.
  .openapi(scanRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const order = await loadWorkOrder(db, workspaceId, orderId);
    return c.json(
      await scanMaterial(db, order, {
        ...c.req.valid("query"),
        allowedOrigins: allowedOrigins(c.req.header("origin")),
      }),
      200,
    );
  })
  .openapi(issueRoute, async (c) =>
    c.json(
      await hidingStock(c, () =>
        move(callOf(c, c.req.valid("param")), "out", c.req.valid("json")),
      ),
      200,
    ),
  )
  .openapi(returnRoute, async (c) =>
    c.json(
      await hidingStock(c, () =>
        move(callOf(c, c.req.valid("param")), "in", c.req.valid("json")),
      ),
      200,
    ),
  )
  .openapi(pickingRoute, async (c) =>
    c.json(
      await createPickingList({
        ...callOf(c, c.req.valid("param")),
        ...c.req.valid("json"),
      }),
      201,
    ),
  )
  .openapi(updateMaterialRoute, async (c) => {
    const { materialId, ...param } = c.req.valid("param");
    return c.json(
      await updateMaterial({
        ...callOf(c, param),
        materialId,
        fields: c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(removeMaterialRoute, async (c) => {
    const { materialId, ...param } = c.req.valid("param");
    await removeMaterial({ ...callOf(c, param), materialId });
    return c.body(null, 204);
  })
  .openapi(outputRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    return c.json(
      await orderOutput(db, await loadWorkOrder(db, workspaceId, orderId)),
      200,
    );
  })
  .openapi(receiveRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    const { idempotencyKey, postingDate, ...body } = c.req.valid("json");
    const receipt = await hidingStock(c, () =>
      onWorkOrder(
        { ...call, idempotencyKey },
        "output_receive",
        async (order, context) => {
          assertMovable(order);
          return receiveOutput(context, {
            ...body,
            order,
            userId: call.userId,
            postingDate:
              postingDate ??
              (await workspaceToday(call.workspaceId, context.tx)),
          });
        },
      ),
    );
    return c.json(receipt, 200);
  })
  .openapi(undoIssueRoute, async (c) => {
    const { workspaceId, orderId, documentId } = c.req.valid("param");
    const done = await undoOwnIssue({
      ...c.req.valid("json"),
      workspaceId,
      orderId,
      documentId,
      userId: c.get("userId") as string,
    });
    return c.json(done, 200);
  })
  .openapi(demandRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { itemIds } = c.req.valid("query");
    return c.json(await demandOf(db, { workspaceId, itemIds }), 200);
  })
  .openapi(itemDemandRoute, async (c) => {
    const { workspaceId, itemId } = c.req.valid("param");
    return c.json(
      await itemDemand(db, {
        workspaceId,
        itemId,
        hiddenProjectIds: await requestHiddenProjectIds(c),
      }),
      200,
    );
  });

export default router;
