import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { dropShipSalesRoutes } from "../drop-ship/routes";
import { publishEvent } from "../events";
import { isInventoryAppOn } from "../inventory/platform";
import { apiRouter, type BaseVariables } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requestLocale } from "../project-template/create";
import { salesDashboard } from "../sales/dashboard";
import { maySeeSalesPrices } from "../sales/platform";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { withSafePosting } from "../utils/posting";
import {
  hasWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import { withdrawOrder } from "./approval";
import { authorizeCancelWork } from "./cancel-work";
import { checkConfirm, confirmOrder } from "./confirm";
import { itemDemand } from "./demand";
import {
  addLines,
  assertOrderOwner,
  lineDefaults,
  removeLine,
  reorderLines,
  updateLine,
  updateOrder,
} from "./edit";
import { emailDraft, sendOrderEmail } from "./email";
import { orderCsv } from "./export";
import {
  cancelOrder,
  closeOrder,
  deleteOrder,
  duplicateOrder,
  reopenOrder,
  setLineClosedShort,
} from "./lifecycle";
import { createLineWork } from "./make";
import { renderConfirmation, renderPackingSlip } from "./pdf";
import {
  listOrders,
  type OrderReader,
  type OrderSort,
  orderDetail,
} from "./queries";
import {
  addLinesRoute,
  cancelRoute,
  closeRoute,
  closeShortRoute,
  confirmCheckRoute,
  confirmRoute,
  createOrderRoute,
  dashboardRoute,
  deleteLineRoute,
  deleteRoute,
  duplicateRoute,
  emailDraftRoute,
  exportRoute,
  getRoute,
  itemDemandRoute,
  lineDefaultsRoute,
  listRoute,
  makeRoute,
  packingSlipRoute,
  pdfRoute,
  reopenRoute,
  sendEmailRoute,
  shipRoute,
  sortLinesRoute,
  updateLineRoute,
  updateRoute,
  withdrawRoute,
} from "./routes";
import { createOrder } from "./service";
import { shipOrder } from "./ship";
import "./records";
import "./share";
import "./subscribers";

// Sales orders, shipping and the sales dashboard: what each route (routes.ts)
// does. Prices and totals are null without sales_price:read; that is decided
// here, per request, and passed on.

type Variables = BaseVariables & { workspaceId: string };

async function orderReader(c: Context): Promise<OrderReader> {
  const [hiddenProjectIds, prices] = await Promise.all([
    requestHiddenProjectIds(c),
    maySeeSalesPrices(c),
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

const paperOf = (paper: "a4" | "letter" | undefined) =>
  paper === "letter" ? "LETTER" : paper ? "A4" : undefined;

type Priced = { unitPrice?: string | null; discountPercent?: string | null };

/** Only people who see prices may write them. */
async function checkPrices(c: Context, lines: readonly Priced[]) {
  if (
    lines.some((line) => line.unitPrice || line.discountPercent) &&
    !(await maySeeSalesPrices(c))
  ) {
    throw new HTTPException(403, {
      message: "Your role can't see sales prices, so it can't set them",
    });
  }
}

const pdf = (rendered: { bytes: Uint8Array; fileName: string }) =>
  new Response(new Uint8Array(rendered.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${rendered.fileName}"`,
      "Cache-Control": "no-store",
    },
  });

const salesOrder = apiRouter<Variables>()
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
      recordType: SALES_ORDER_RECORD_TYPE,
      userId: c.get("userId"),
      rows,
    });
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="sales-orders-${await workspaceToday(workspaceId)}.csv"`,
        "Cache-Control": "no-store",
        "X-Margaya-Truncated": String(truncated),
      },
    });
  })
  .openapi(dashboardRoute, async (c) => {
    const [reader, can] = await Promise.all([
      orderReader(c),
      workspacePermissionChecker(c),
    ]);
    return c.json(
      await salesDashboard(
        { ...reader, can, userId: c.get("userId") },
        c.req.valid("query"),
      ),
      200,
    );
  })
  .openapi(itemDemandRoute, async (c) => {
    const { workspaceId, itemId } = c.req.valid("param");
    return c.json(await itemDemand(workspaceId, itemId), 200);
  })
  .openapi(getRoute, async (c) =>
    c.json(await detailOf(c, c.req.valid("param").orderId), 200),
  )
  .openapi(pdfRoute, async (c) => {
    const query = c.req.valid("query");
    return pdf(
      await renderConfirmation({
        ...c.req.valid("param"),
        prices: await maySeeSalesPrices(c),
        locale: await requestLocale(c, query.locale),
        paper: paperOf(query.paper),
      }),
    );
  })
  .openapi(packingSlipRoute, async (c) => {
    const query = c.req.valid("query");
    return pdf(
      await renderPackingSlip({
        ...c.req.valid("param"),
        locale: await requestLocale(c, query.locale),
        paper: paperOf(query.paper),
      }),
    );
  })
  .openapi(createOrderRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { idempotencyKey, ...body } = c.req.valid("json");
    const userId = c.get("userId");
    await checkPrices(c, body.lines);
    if (body.ownerId) await assertOrderOwner(db, workspaceId, body.ownerId);
    const { result } = await withSafePosting(
      {
        workspaceId,
        userId,
        scope: "sales.order_create",
        recordType: SALES_ORDER_RECORD_TYPE,
        // There is no order to lock yet; the key makes a retry safe.
        recordId: "new",
        idempotencyKey,
        lock: async () => true,
      },
      (_, context) => createOrder(context, { ...body, workspaceId, userId }),
    );
    return c.json(result, 200);
  })
  .openapi(updateRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    const { readAt, ...patch } = c.req.valid("json");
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
      { workspaceId, orderId, prices: await maySeeSalesPrices(c) },
      c.req.valid("query"),
    );
    return c.json(defaults, 200);
  })
  .openapi(addLinesRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    const body = c.req.valid("json");
    await checkPrices(c, body.lines);
    await addLines({ ...callOf(c, orderId), ...body });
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
    await checkPrices(c, [patch]);
    await updateLine({ ...callOf(c, orderId), readAt, lineId, patch });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(deleteLineRoute, async (c) => {
    const { orderId, lineId } = c.req.valid("param");
    await removeLine({ ...callOf(c, orderId), lineId });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(confirmCheckRoute, async (c) =>
    c.json(await checkConfirm(c.req.valid("param")), 200),
  )
  .openapi(confirmRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").orderId);
    return c.json(await confirmOrder({ ...call, ...c.req.valid("json") }), 200);
  })
  .openapi(withdrawRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await withdrawOrder(callOf(c, orderId));
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(closeRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await closeOrder({ ...callOf(c, orderId), ...c.req.valid("json") });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(cancelRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    const body = c.req.valid("json");
    const cancelWork = await authorizeCancelWork(
      c,
      orderId,
      body.cancelWork ?? [],
    );
    await cancelOrder({ ...callOf(c, orderId), ...body, cancelWork });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { orderId } = c.req.valid("param");
    await reopenOrder(callOf(c, orderId));
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(closeShortRoute, async (c) => {
    const { orderId, lineId } = c.req.valid("param");
    await setLineClosedShort({
      ...callOf(c, orderId),
      lineId,
      ...c.req.valid("json"),
    });
    return c.json(await detailOf(c, orderId), 200);
  })
  .openapi(makeRoute, async (c) => {
    const { orderId, lineId } = c.req.valid("param");
    const { idempotencyKey, ...body } = c.req.valid("json");
    const work = await createLineWork(
      c,
      { ...callOf(c, orderId), idempotencyKey },
      { ...body, lineId },
    );
    return c.json(work, 200);
  })
  .openapi(shipRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    if (
      (await isInventoryAppOn(workspaceId)) &&
      !(await hasWorkspacePermission(c, { stock: ["move"] }))
    ) {
      throw new HTTPException(403, {
        message: "Shipping moves stock here, which needs stock:move",
      });
    }
    const call = callOf(c, orderId);
    return c.json(await shipOrder({ ...call, ...c.req.valid("json") }), 200);
  })
  .openapi(emailDraftRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").orderId);
    const locale = await requestLocale(c, c.req.valid("query").locale);
    return c.json(await emailDraft({ ...call, locale }), 200);
  })
  .openapi(sendEmailRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").orderId);
    const { paper, locale, ...body } = c.req.valid("json");
    if (!(await maySeeSalesPrices(c))) {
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
  // "Ship from supplier".
  .route("/", dropShipSalesRoutes);

export default salesOrder;
