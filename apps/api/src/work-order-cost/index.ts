import type { Context } from "hono";
import db from "../database";
import { publishEvent } from "../events";
import { apiRouter, type BaseVariables } from "../openapi";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { requestHiddenProjectIds } from "../project/visibility";
import { requestLocale } from "../project-template/create";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import { loadWorkOrder } from "../work-order/service";
import {
  productionDashboard,
  workInProgressCsv,
  workInProgressList,
} from "./dashboard";
import { addManualCost, priceMissing, removeManualCost } from "./manual";
import { renderProductionRecordPdf } from "./record-pdf";
import { listRecords, recordVersion, saveRecord, signRecord } from "./records";
import {
  addCostRoute,
  confirmRoute,
  costRoute,
  dashboardRoute,
  inProgressExportRoute,
  inProgressRoute,
  priceRoute,
  recordPdfRoute,
  recordRoute,
  recordsRoute,
  removeCostRoute,
  reviewRoute,
  saveRecordRoute,
} from "./routes";
import { orderCostSummary } from "./summary";

// Mounted at /production. Paths: /{workspaceId}/orders/{orderId}/cost…,
// /{workspaceId}/orders/{orderId}/records…, /{workspaceId}/dashboard….

type OrderParam = { workspaceId: string; orderId: string };

const callOf = (c: Context, { workspaceId, orderId }: OrderParam) => ({
  workspaceId,
  orderId,
  userId: c.get("userId") as string,
});

const orderOf = ({ workspaceId, orderId }: OrderParam) =>
  loadWorkOrder(db, workspaceId, orderId);

const readerOf = async (c: Context, workspaceId: string) => ({
  workspaceId,
  hiddenProjectIds: await requestHiddenProjectIds(c),
});

const router = apiRouter<BaseVariables>()
  .openapi(costRoute, async (c) =>
    c.json(await orderCostSummary(await orderOf(c.req.valid("param"))), 200, {
      "Cache-Control": "no-store",
    }),
  )
  .openapi(addCostRoute, async (c) =>
    c.json(
      await addManualCost({
        ...callOf(c, c.req.valid("param")),
        ...c.req.valid("json"),
      }),
      201,
    ),
  )
  .openapi(removeCostRoute, async (c) => {
    const param = c.req.valid("param");
    await removeManualCost({ ...callOf(c, param), costId: param.costId });
    return c.body(null, 204);
  })
  .openapi(priceRoute, async (c) => {
    const param = c.req.valid("param");
    await priceMissing(callOf(c, param));
    return c.json(await orderCostSummary(await orderOf(param)), 200);
  })
  .openapi(recordsRoute, async (c) =>
    c.json(await listRecords(await orderOf(c.req.valid("param"))), 200),
  )
  .openapi(saveRecordRoute, async (c) =>
    c.json(
      await saveRecord({
        ...callOf(c, c.req.valid("param")),
        ...c.req.valid("json"),
      }),
      201,
    ),
  )
  .openapi(recordRoute, async (c) => {
    const param = c.req.valid("param");
    return c.json(
      await recordVersion(await orderOf(param), param.version),
      200,
    );
  })
  .openapi(reviewRoute, async (c) => {
    const param = c.req.valid("param");
    await signRecord({
      ...callOf(c, param),
      version: param.version,
      to: "reviewed",
    });
    return c.body(null, 204);
  })
  .openapi(confirmRoute, async (c) => {
    const param = c.req.valid("param");
    await signRecord({
      ...callOf(c, param),
      version: param.version,
      to: "confirmed",
    });
    return c.body(null, 204);
  })
  .openapi(recordPdfRoute, async (c) => {
    const param = c.req.valid("param");
    const query = c.req.valid("query");
    const rendered = await renderProductionRecordPdf({
      order: await orderOf(param),
      version: param.version,
      locale: await requestLocale(c, query.locale),
      paper: query.paper && (query.paper === "letter" ? "LETTER" : "A4"),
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
  .openapi(dashboardRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await productionDashboard(
        {
          ...(await readerOf(c, workspaceId)),
          costs: await hasWorkspacePermission(c, { cost: ["read"] }),
        },
        c.req.valid("query"),
      ),
      200,
    );
  })
  .openapi(inProgressExportRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { csv, rows, truncated } = await workInProgressCsv(
      await readerOf(c, workspaceId),
    );
    await publishEvent("record.list_exported", {
      workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      userId: c.get("userId"),
      rows,
    });
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="work-in-progress-${await workspaceToday(workspaceId)}.csv"`,
        "Cache-Control": "no-store",
        "X-Margaya-Truncated": String(truncated),
      },
    });
  })
  .openapi(inProgressRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { limit, offset } = c.req.valid("query");
    const found = await workInProgressList(await readerOf(c, workspaceId), {
      limit: limit + 1,
      offset,
    });
    return c.json(
      { orders: found.slice(0, limit), more: found.length > limit },
      200,
    );
  });

export default router;
