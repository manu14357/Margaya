import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { dropShipPurchaseRoutes } from "../drop-ship/routes";
import { publishEvent } from "../events";
import { isInventoryAppOn } from "../inventory/platform";
import { apiRouter, type BaseVariables } from "../openapi";
import {
  assertProjectVisible,
  requestHiddenProjectIds,
} from "../project/visibility";
import { requestLocale } from "../project-template/create";
import { maySeePrices } from "../purchasing/platform";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import { loadWorkspaceTask } from "../record-link/service";
import { previewSupplierPrices } from "../supplier/lookup";
import supplierReturnRoutes from "../supplier-return/routes";
import { withSafePosting } from "../utils/posting";
import {
  hasWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import { acknowledgeOrder } from "./acknowledge";
import { onOrder } from "./action";
import { withdrawOrder } from "./approval";
import { loadOrder, loadOrderLines } from "./core";
import { createPurchaseOrder } from "./create";
import { purchasingDashboard } from "./dashboard";
import {
  addLines,
  lineDefaults,
  removeLine,
  reorderLines,
  updateLine,
  updateOrder,
} from "./edit";
import { emailDraft, sendOrderEmail } from "./email";
import { orderCsv } from "./export";
import {
  amendOrder,
  cancelOrder,
  closeOrder,
  deleteOrder,
  discardAmendment,
  duplicateOrder,
  orderPriceInputs,
  reopenOrder,
  saveOrderPrices,
  setLineShortClosed,
} from "./lifecycle";
import { renderOrderPdf } from "./pdf";
import {
  listOrders,
  type OrderReader,
  type OrderSort,
  orderDetail,
  orderRevisions,
} from "./queries";
import { receiveOrder } from "./receive";
import { checkRelease, releaseOrder } from "./release";
import {
  addLinesRoute,
  amendRoute,
  cancelRoute,
  closeRoute,
  confirmRoute,
  createOrderRoute,
  dashboardRoute,
  deleteLineRoute,
  deleteRoute,
  discardRoute,
  duplicateRoute,
  emailDraftRoute,
  exportRoute,
  getRoute,
  lineDefaultsRoute,
  listRoute,
  pdfRoute,
  previewPricesRoute,
  receiveRoute,
  releaseCheckRoute,
  releaseRoute,
  reopenRoute,
  revisionsRoute,
  savePricesRoute,
  sendEmailRoute,
  shortCloseRoute,
  sortLinesRoute,
  updateLineRoute,
  updateRoute,
  withdrawRoute,
} from "./routes";
import "./records";
import "./subscribers";

// Purchase orders, receiving and the purchasing dashboard: what each route
// (routes.ts) does. Prices and totals are null without purchase_order:update
// or cost:read; that is decided here, per request, and passed on.

type Variables = BaseVariables & { workspaceId: string };

export async function orderReader(c: Context): Promise<OrderReader> {
  const [hiddenProjectIds, prices] = await Promise.all([
    requestHiddenProjectIds(c),
    maySeePrices(c),
  ]);
  return { workspaceId: c.get("workspaceId"), hiddenProjectIds, prices };
}

async function detailOf(c: Context, orderId: string) {
  const [reader, can] = await Promise.all([
    orderReader(c),
    workspacePermissionChecker(c),
  ]);
  return orderDetail({ ...reader, can }, orderId);
}

const callOf = (c: Context, orderId: string) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
  orderId,
});

async function checkProject(c: Context, projectId: string | null | undefined) {
  if (!projectId) return;
  await assertProjectVisible(c.get("userId"), projectId);
  if ((await requestHiddenProjectIds(c)).includes(projectId)) {
    throw new HTTPException(404, { message: "Project not found" });
  }
}

const paperOf = (paper: "a4" | "letter" | undefined) =>
  paper === "letter" ? "LETTER" : paper ? "A4" : undefined;

type Priced = {
  shippingCost?: string;
  taxAmount?: string;
  lines: { unitPrice?: string | null; setupPrice?: string | null }[];
};

/** Only people who see prices may write them. */
async function checkPrices(c: Context, body: Priced) {
  const named =
    body.shippingCost ||
    body.taxAmount ||
    body.lines.some((line) => line.unitPrice || line.setupPrice);
  if (named && !(await maySeePrices(c))) {
    throw new HTTPException(403, {
      message: "Your role can't see prices, so it can't set them",
    });
  }
}

const purchaseOrder = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { sort, limit, offset, ...filter } = c.req.valid("query");
    return c.json(
      await listOrders(await orderReader(c), filter, {
        sort: sort.replace("-", "") as OrderSort,
        desc: sort.startsWith("-"),
        limit,
        offset,
      }),
      200,
    );
  })
  .openapi(exportRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { csv, rows, truncated } = await orderCsv(
      await orderReader(c),
      c.req.valid("query"),
    );
    await publishEvent("record.list_exported", {
      workspaceId,
      recordType: PURCHASE_ORDER_RECORD_TYPE,
      userId: c.get("userId"),
      rows,
    });
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="purchase-orders-${await workspaceToday(workspaceId)}.csv"`,
        "Cache-Control": "no-store",
        "X-Margaya-Truncated": String(truncated),
      },
    });
  })
  .openapi(dashboardRoute, async (c) =>
    c.json(
      await purchasingDashboard(await orderReader(c), c.req.valid("query")),
      200,
    ),
  )
  .openapi(getRoute, async (c) =>
    c.json(await detailOf(c, c.req.valid("param").orderId), 200),
  )
  .openapi(revisionsRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    const revisions = await orderRevisions(await orderReader(c), orderId);
    return c.json({ revisions }, 200);
  })
  .openapi(pdfRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const query = c.req.valid("query");
    const rendered = await renderOrderPdf({
      workspaceId,
      orderId,
      revision: query.revision,
      prices: await maySeePrices(c),
      locale: await requestLocale(c, query.locale),
      paper: paperOf(query.paper),
    });
    return new Response(new Uint8Array(rendered.bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${rendered.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(createOrderRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { idempotencyKey, ...body } = c.req.valid("json");
    const userId = c.get("userId");
    await checkPrices(c, body);
    await checkProject(c, body.projectId);
    if (body.taskId) {
      const task = await loadWorkspaceTask(db, workspaceId, body.taskId);
      if (!task) throw new HTTPException(404, { message: "Task not found" });
      await checkProject(c, task.projectId);
    }
    const { result } = await withSafePosting(
      {
        workspaceId,
        userId,
        scope: "purchasing.order_create",
        recordType: PURCHASE_ORDER_RECORD_TYPE,
        // There is no order to lock yet; the key makes a retry safe.
        recordId: "new",
        idempotencyKey,
        lock: async () => true,
      },
      (_, context) =>
        createPurchaseOrder(context, { ...body, workspaceId, userId }),
    );
    return c.json(result, 200);
  })
  .openapi(updateRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    const { readAt, ...patch } = c.req.valid("json");
    await checkProject(c, patch.projectId);
    await updateOrder({ ...callOf(c, orderId), readAt, patch });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    await deleteOrder(callOf(c, c.req.valid("param").orderId));
    return c.body(null, 204);
  })
  .openapi(duplicateRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").orderId);
    const copy = await duplicateOrder({ ...call, ...c.req.valid("json") });
    return c.json(copy, 200);
  })
  .openapi(lineDefaultsRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const defaults = await lineDefaults(
      { workspaceId, orderId, prices: await maySeePrices(c) },
      c.req.valid("query"),
    );
    return c.json(defaults, 200);
  })
  .openapi(addLinesRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await addLines({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(sortLinesRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await reorderLines({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(updateLineRoute, async (c) => {
    const { orderId, lineId } = c.req.valid("param");
    const { readAt, ...patch } = c.req.valid("json");
    await updateLine({ ...callOf(c, orderId), readAt, lineId, patch });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(deleteLineRoute, async (c) => {
    const { orderId, lineId } = c.req.valid("param");
    await removeLine({ ...callOf(c, orderId), lineId });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(releaseCheckRoute, async (c) =>
    c.json(await checkRelease(c.req.valid("param")), 200),
  )
  .openapi(releaseRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").orderId);
    const outcome = await releaseOrder({ ...call, ...c.req.valid("json") });
    return c.json(outcome, 200);
  })
  .openapi(withdrawRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await withdrawOrder(callOf(c, orderId));
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(amendRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await amendOrder({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(discardRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await discardAmendment(callOf(c, orderId));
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
  .openapi(reopenRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await reopenOrder(callOf(c, orderId));
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(shortCloseRoute, async (c) => {
    const { orderId, lineId } = c.req.valid("param");
    const call = { ...callOf(c, orderId), lineId };
    await setLineShortClosed({ ...call, ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(confirmRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    const call = callOf(c, orderId);
    await onOrder(call, "order_confirm", (_order, _lines, context) =>
      acknowledgeOrder(context, { ...call, ...c.req.valid("json") }),
    );
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(previewPricesRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const order = await loadOrder(db, workspaceId, orderId);
    const lines = await loadOrderLines(db, order.id);
    const changes = await previewSupplierPrices(
      db,
      orderPriceInputs(order, lines),
    );
    return c.json({ changes }, 200);
  })
  .openapi(savePricesRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").orderId);
    return c.json(await saveOrderPrices(call), 200);
  })
  .openapi(receiveRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    if (
      (await isInventoryAppOn(workspaceId)) &&
      !(await hasWorkspacePermission(c, { stock: ["move"] }))
    ) {
      throw new HTTPException(403, {
        message: "Receiving moves stock here, which needs stock:move",
      });
    }
    const body = c.req.valid("json");
    if (
      body.savePrices &&
      !(await hasWorkspacePermission(c, {
        purchase_order: ["update"],
        supplier: ["update"],
      }))
    ) {
      throw new HTTPException(403, {
        message:
          "Saving prices to the supplier needs purchase_order:update and supplier:update",
      });
    }
    const call = callOf(c, orderId);
    const receipt = await receiveOrder({ ...call, ...body });
    return c.json(receipt, 200);
  })
  .openapi(emailDraftRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").orderId);
    const locale = await requestLocale(c, c.req.valid("query").locale);
    return c.json(await emailDraft({ ...call, locale }), 200);
  })
  .openapi(sendEmailRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").orderId);
    const { paper, locale, ...body } = c.req.valid("json");
    if (!(await maySeePrices(c))) {
      throw new HTTPException(403, {
        message: "The order holds prices your role can't see",
      });
    }
    const sent = await sendOrderEmail({
      ...call,
      ...body,
      locale: await requestLocale(c, locale),
      paper: paperOf(paper),
    });
    return c.json(sent, 200);
  })
  // "Record drop shipment".
  .route("/", dropShipPurchaseRoutes)
  .route("/", supplierReturnRoutes);

export default purchaseOrder;
