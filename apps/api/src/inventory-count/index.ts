import type { Context } from "hono";
import { requireInventoryApp } from "../inventory/platform";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { recordImportReportSchema } from "../record-import";
import { allowedOrigins } from "../scan/resolve";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  requireStockFloor,
  requireStockReadOrCount,
  stockViewer,
} from "./access";
import { createCount, deleteCount, updateCount } from "./counts";
import { exportCount, importCount } from "./csv";
import { floorBin, floorItem, scanFloorCode } from "./floor";
import {
  cancelCount,
  confirmCount,
  postCount,
  reopenCount,
  startCount,
} from "./lifecycle";
import { getCount, listCounts, listLines, loadCount } from "./queries";
import "./records";
import db from "../database";
import {
  alreadyCountedSchema,
  countEntrySchema,
  countLineListSchema,
  countLineSchema,
  countListSchema,
  countSchema,
  deletedCountSchema,
  floorBinStockSchema,
  floorItemStockSchema,
  floorScanSchema,
} from "./response";
import { recordEntry, removeFoundLine, updateLine } from "./results";
import {
  confirmCountBody,
  countEntryBody,
  countLineParam,
  countParam,
  createCountBody,
  floorBinParam,
  floorItemParam,
  floorScanQuery,
  importCountBody,
  listCountsQuery,
  listLinesQuery,
  postCountBody,
  reopenCountBody,
  updateCountBody,
  updateLineBody,
  workspaceParam,
} from "./schema";
import "./subscribers";
import { MAX_IMPORT_BYTES } from "./types";

// Stock counts and the floor Scan page, mounted under /api/inventory (tag
// "Inventory"). Every route needs the Inventory app on (403 APP_DISABLED
// otherwise).
//
// Reading a count needs stock:read or stock:count; recording results needs
// stock:count; planning a count needs both; posting it also needs
// stock:adjust. The floor lookups also serve people who only move stock. What
// the books expect is shown by access.ts alone. No response carries a cost or
// a price.
//
// A shared device may call the Scan page's routes only, named one by one in
// shared-device/scope.ts: a new route here stays off devices until it is
// added there on purpose.

const TAGS = ["Inventory"];
const APP_OFF = "the Inventory app is off in this workspace";
const app = requireInventoryApp();

type Variables = BaseVariables & { workspaceId: string };

const READ_OR_COUNT = [
  workspaceAccess.fromParam(),
  requireStockReadOrCount,
  app,
];
const FLOOR = [workspaceAccess.fromParam(), requireStockFloor, app];
const needs = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  app,
];
const COUNT = needs({ stock: ["count"] });
const PLAN = needs({ stock: ["read", "count"] });
const POST = needs({ stock: ["read", "count", "adjust"] });

const noRead = errorResponse(
  `No workspace access, missing stock:read and stock:count, or ${APP_OFF}`,
);
const noFloor = errorResponse(
  `No workspace access, missing stock:read, stock:count and stock:move, or ${APP_OFF}`,
);
const noCount = errorResponse(`Missing stock:count, or ${APP_OFF}`);
const noPlan = errorResponse(
  `Missing stock:read or stock:count, or ${APP_OFF}`,
);
const noPost = errorResponse(
  `Missing stock:read, stock:count or stock:adjust, or ${APP_OFF}`,
);
const notFound = errorResponse("No such stock count in this workspace");
const wrongStatus = errorResponse("The count's status doesn't allow it");

const jsonBody = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

// --- counts -----------------------------------------------------------------

const listRoute = createRoute({
  method: "get",
  operationId: "listStockCounts",
  path: "/{workspaceId}/counts",
  tags: TAGS,
  summary: "List stock counts",
  description:
    "Stock counts, newest first, with how far counting is. Needs stock:read or stock:count.",
  middleware: READ_OR_COUNT,
  request: { params: workspaceParam, query: listCountsQuery },
  responses: {
    200: jsonResponse("The counts", countListSchema),
    400: errorResponse("Invalid cursor"),
    403: noRead,
  },
});

const planRoute = createRoute({
  method: "post",
  operationId: "createStockCount",
  path: "/{workspaceId}/counts",
  tags: TAGS,
  summary: "Create a stock count",
  description:
    "A draft: which site, bins, items or categories to count. Nothing is listed until it is started. Counts are blind unless you turn that off. Needs stock:read and stock:count.",
  middleware: PLAN,
  request: { params: workspaceParam, body: jsonBody(createCountBody) },
  responses: {
    200: jsonResponse("The count", countSchema),
    400: errorResponse("An unknown site, bin, item, category or task"),
    403: noPlan,
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getStockCount",
  path: "/{workspaceId}/counts/{countId}",
  tags: TAGS,
  summary: "Get a stock count",
  description:
    "One count with its scope, progress, approval and the actions it allows now. Needs stock:read or stock:count.",
  middleware: READ_OR_COUNT,
  request: { params: countParam },
  responses: {
    200: jsonResponse("The count", countSchema),
    403: noRead,
    404: notFound,
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateStockCount",
  path: "/{workspaceId}/counts/{countId}",
  tags: TAGS,
  summary: "Edit a stock count",
  description:
    "Changes the name, notes and linked task at any time before posting; the site, scope and blind counting only while it is a draft. Needs stock:read and stock:count.",
  middleware: PLAN,
  request: { params: countParam, body: jsonBody(updateCountBody) },
  responses: {
    200: jsonResponse("The count", countSchema),
    400: errorResponse("An unknown site, bin, item, category or task"),
    403: noPlan,
    404: notFound,
    409: wrongStatus,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteStockCount",
  path: "/{workspaceId}/counts/{countId}",
  tags: TAGS,
  summary: "Delete a draft stock count",
  description:
    "Only a draft can be deleted; a count that has started is cancelled instead, so its history stays. Needs stock:read and stock:count.",
  middleware: PLAN,
  request: { params: countParam },
  responses: {
    200: jsonResponse("What was deleted", deletedCountSchema),
    403: noPlan,
    404: notFound,
    409: wrongStatus,
  },
});

// --- life cycle -------------------------------------------------------------

const startRoute = createRoute({
  method: "post",
  operationId: "startStockCount",
  path: "/{workspaceId}/counts/{countId}/start",
  tags: TAGS,
  summary: "Start counting",
  description:
    "Freezes what the books hold in the count's scope and lists every place to count. Refused with 422 when the area is too large or another open count covers part of it. Stock can keep moving while people count. Needs stock:read and stock:count.",
  middleware: PLAN,
  request: { params: countParam },
  responses: {
    200: jsonResponse("The count", countSchema),
    403: noPlan,
    404: notFound,
    ...preflightResponses,
  },
});

const confirmRoute = createRoute({
  method: "post",
  operationId: "confirmStockCount",
  path: "/{workspaceId}/counts/{countId}/confirm",
  tags: TAGS,
  summary: "Finish counting",
  description:
    "Closes the count for results so it can be reviewed and posted. Places without a result answer a warning first (409); their stock stays as it is. Needs stock:count.",
  middleware: COUNT,
  request: { params: countParam, body: jsonBody(confirmCountBody) },
  responses: {
    200: jsonResponse("The count", countSchema),
    403: noCount,
    404: notFound,
    ...preflightResponses,
  },
});

const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenStockCount",
  path: "/{workspaceId}/counts/{countId}/reopen",
  tags: TAGS,
  summary: "Reopen a stock count",
  description:
    "Back to counting. Lines named in recountLineIds lose their result and are counted again; a pending approval request is withdrawn. Needs stock:read and stock:count.",
  middleware: PLAN,
  request: { params: countParam, body: jsonBody(reopenCountBody) },
  responses: {
    200: jsonResponse("The count", countSchema),
    403: noPlan,
    404: notFound,
    409: wrongStatus,
  },
});

const postRoute = createRoute({
  method: "post",
  operationId: "postStockCount",
  path: "/{workspaceId}/counts/{countId}/post",
  tags: TAGS,
  summary: "Post a stock count",
  description:
    "Books the difference of every counted place: the result minus what the books held when it was counted, so stock that moved before or after is neither lost nor counted twice. When an approval policy covers counts, the answer is the count waiting for approval; it posts once approved. Posting twice writes nothing new. Needs stock:read, stock:count and stock:adjust.",
  middleware: POST,
  request: { params: countParam, body: jsonBody(postCountBody) },
  responses: {
    200: jsonResponse("The count, posted or in approval", countSchema),
    400: errorResponse("A posting date in the future"),
    403: noPost,
    404: notFound,
    ...preflightResponses,
  },
});

const cancelRoute = createRoute({
  method: "post",
  operationId: "cancelStockCount",
  path: "/{workspaceId}/counts/{countId}/cancel",
  tags: TAGS,
  summary: "Cancel a stock count",
  description:
    "Ends the count without changing any stock. Its results stay readable. Needs stock:read and stock:count.",
  middleware: PLAN,
  request: { params: countParam },
  responses: {
    200: jsonResponse("The count", countSchema),
    403: noPlan,
    404: notFound,
    409: wrongStatus,
  },
});

// --- results ----------------------------------------------------------------

const linesRoute = createRoute({
  method: "get",
  operationId: "listStockCountLines",
  path: "/{workspaceId}/counts/{countId}/lines",
  tags: TAGS,
  summary: "List the places of a stock count",
  description:
    "Every item and bin to count with its result, ordered by bin. The quantities the books hold are null while they are hidden from you. Needs stock:read or stock:count.",
  middleware: READ_OR_COUNT,
  request: { params: countParam, query: listLinesQuery },
  responses: {
    200: jsonResponse("The places", countLineListSchema),
    400: errorResponse("Invalid cursor"),
    403: errorResponse(
      `Differences of a blind count without stock:adjust, no workspace access, missing stock:read and stock:count, or ${APP_OFF}`,
    ),
    404: notFound,
  },
});

const entryRoute = createRoute({
  method: "post",
  operationId: "recordStockCountResult",
  path: "/{workspaceId}/counts/{countId}/entries",
  tags: TAGS,
  summary: "Record a count result",
  description:
    "What was counted of one item in one bin. An item that isn't on the list for that bin is added to it. A place that has a result already answers 409 ALREADY_COUNTED until you choose to add to it or replace it. Needs stock:count.",
  middleware: COUNT,
  request: { params: countParam, body: jsonBody(countEntryBody) },
  responses: {
    200: jsonResponse("The line", countEntrySchema),
    400: errorResponse(
      "An unknown item or bin, or a place outside the count's scope",
    ),
    403: noCount,
    404: notFound,
    409: {
      description:
        "ALREADY_COUNTED with the result so far, the count is not open, or stock moved here since the result to add to",
      content: { "application/json": { schema: alreadyCountedSchema } },
    },
  },
});

const updateLineRoute = createRoute({
  method: "patch",
  operationId: "updateStockCountLine",
  path: "/{workspaceId}/counts/{countId}/lines/{lineId}",
  tags: TAGS,
  summary: "Edit a count result",
  description:
    "Sets or clears one line's result or note. Send the result you saw as `previous` so a change by someone else is not overwritten (409). Needs stock:count.",
  middleware: COUNT,
  request: { params: countLineParam, body: jsonBody(updateLineBody) },
  responses: {
    200: jsonResponse("The line", countLineSchema),
    400: errorResponse("Invalid quantity"),
    403: noCount,
    404: errorResponse("No such count or line"),
    409: {
      description:
        "ALREADY_COUNTED with the result so far, or the count is not open",
      content: { "application/json": { schema: alreadyCountedSchema } },
    },
  },
});

const deleteLineRoute = createRoute({
  method: "delete",
  operationId: "removeStockCountLine",
  path: "/{workspaceId}/counts/{countId}/lines/{lineId}",
  tags: TAGS,
  summary: "Remove an item added while counting",
  description: "Only lines a counter added can be removed. Needs stock:count.",
  middleware: COUNT,
  request: { params: countLineParam },
  responses: {
    200: jsonResponse("What was removed", deletedCountSchema),
    403: noCount,
    404: errorResponse("No such count or line"),
    409: wrongStatus,
  },
});

const exportRoute = createRoute({
  method: "get",
  operationId: "exportStockCount",
  path: "/{workspaceId}/counts/{countId}/export",
  tags: TAGS,
  summary: "Export a stock count as CSV",
  description:
    "The count sheet: one row per place, with its result. It can be filled in and imported again. The quantities the books hold are columns only when you may see them. Needs stock:read or stock:count.",
  middleware: READ_OR_COUNT,
  request: { params: countParam },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" } } },
    },
    403: noRead,
    404: notFound,
  },
});

const importRoute = createRoute({
  method: "post",
  operationId: "importStockCount",
  path: "/{workspaceId}/counts/{countId}/import",
  tags: TAGS,
  summary: "Import count results from CSV",
  description:
    "Reads a filled-in count sheet: bin, item, revision, lot, counted and note. A dry run reports every problem and writes nothing; a file with a problem is never written in part. Rows without a number are left alone. Needs stock:count.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ stock: ["count"] }),
    app,
  ],
  request: { params: countParam, body: jsonBody(importCountBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      recordImportReportSchema,
    ),
    400: errorResponse("A file that can't be read, or a wrong time"),
    403: noCount,
    404: notFound,
    409: wrongStatus,
    413: errorResponse("The file is too large"),
  },
});

// --- the floor Scan page ----------------------------------------------------

const scanRoute = createRoute({
  method: "get",
  operationId: "scanStockCode",
  path: "/{workspaceId}/scan",
  tags: TAGS,
  summary: "Look up a scanned code on the floor",
  description:
    "The bins and items a bin code, an item number or a label's link names. When nothing has that code, up to eight that come close, with exact false. Needs stock:read, stock:count or stock:move.",
  middleware: FLOOR,
  request: { params: workspaceParam, query: floorScanQuery },
  responses: {
    200: jsonResponse("What the code names", floorScanSchema),
    403: noFloor,
  },
});

const scanBinRoute = createRoute({
  method: "get",
  operationId: "getStockAtLocation",
  path: "/{workspaceId}/scan/bins/{binId}",
  tags: TAGS,
  summary: "What is in a bin",
  description:
    "The items in one bin, up to 100. Quantities are null while an open blind count covers them, unless you may adjust stock, and without stock:read. Needs stock:read, stock:count or stock:move.",
  middleware: FLOOR,
  request: { params: floorBinParam },
  responses: {
    200: jsonResponse("The bin and its stock", floorBinStockSchema),
    403: noFloor,
    404: errorResponse("No such stock location in this workspace"),
  },
});

const scanItemRoute = createRoute({
  method: "get",
  operationId: "getStockOfItem",
  path: "/{workspaceId}/scan/items/{itemId}",
  tags: TAGS,
  summary: "Where an item is",
  description:
    "The places that hold one item, up to 100. Quantities are null while an open blind count covers them, unless you may adjust stock, and without stock:read. Needs stock:read, stock:count or stock:move.",
  middleware: FLOOR,
  request: { params: floorItemParam },
  responses: {
    200: jsonResponse("The item and where it is", floorItemStockSchema),
    403: noFloor,
    404: errorResponse("No such item in this workspace"),
  },
});

const view = async (c: Context, countId: string) =>
  getCount(
    c.get("workspaceId"),
    countId,
    await stockViewer(c),
    await requestHiddenProjectIds(c),
  );

const inventoryCount = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(
      await listCounts(
        c.get("workspaceId"),
        await stockViewer(c),
        c.req.valid("query"),
      ),
      200,
    ),
  )
  .openapi(planRoute, async (c) => {
    const countId = await createCount({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      hiddenProjects: await requestHiddenProjectIds(c),
      ...c.req.valid("json"),
    });
    return c.json(await view(c, countId), 200);
  })
  .openapi(getRoute, async (c) =>
    c.json(await view(c, c.req.valid("param").countId), 200),
  )
  .openapi(updateRoute, async (c) => {
    const { countId } = c.req.valid("param");
    await updateCount({
      workspaceId: c.get("workspaceId"),
      countId,
      userId: c.get("userId"),
      hiddenProjects: await requestHiddenProjectIds(c),
      patch: c.req.valid("json"),
    });
    return c.json(await view(c, countId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { countId } = c.req.valid("param");
    await deleteCount({ workspaceId: c.get("workspaceId"), countId });
    return c.json({ id: countId }, 200);
  })
  .openapi(startRoute, async (c) => {
    const { countId } = c.req.valid("param");
    await startCount({
      workspaceId: c.get("workspaceId"),
      countId,
      userId: c.get("userId"),
    });
    return c.json(await view(c, countId), 200);
  })
  .openapi(confirmRoute, async (c) => {
    const { countId } = c.req.valid("param");
    await confirmCount({
      workspaceId: c.get("workspaceId"),
      countId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(await view(c, countId), 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { countId } = c.req.valid("param");
    await reopenCount({
      workspaceId: c.get("workspaceId"),
      countId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(await view(c, countId), 200);
  })
  .openapi(postRoute, async (c) => {
    const { countId } = c.req.valid("param");
    await postCount({
      workspaceId: c.get("workspaceId"),
      countId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(await view(c, countId), 200);
  })
  .openapi(cancelRoute, async (c) => {
    const { countId } = c.req.valid("param");
    await cancelCount({
      workspaceId: c.get("workspaceId"),
      countId,
      userId: c.get("userId"),
    });
    return c.json(await view(c, countId), 200);
  })
  .openapi(linesRoute, async (c) => {
    const count = await loadCount(
      db,
      c.get("workspaceId"),
      c.req.valid("param").countId,
    );
    return c.json(
      await listLines(count, await stockViewer(c), c.req.valid("query")),
      200,
    );
  })
  .openapi(entryRoute, async (c) =>
    c.json(
      await recordEntry({
        workspaceId: c.get("workspaceId"),
        countId: c.req.valid("param").countId,
        userId: c.get("userId"),
        viewer: await stockViewer(c),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(updateLineRoute, async (c) =>
    c.json(
      await updateLine({
        ...c.req.valid("param"),
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        viewer: await stockViewer(c),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(deleteLineRoute, async (c) => {
    const { countId, lineId } = c.req.valid("param");
    await removeFoundLine({
      workspaceId: c.get("workspaceId"),
      countId,
      lineId,
    });
    return c.json({ id: lineId }, 200);
  })
  .openapi(exportRoute, async (c) => {
    const { csv, fileName } = await exportCount(
      c.get("workspaceId"),
      c.req.valid("param").countId,
      await stockViewer(c),
    );
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(importRoute, async (c) =>
    c.json(
      await importCount({
        workspaceId: c.get("workspaceId"),
        countId: c.req.valid("param").countId,
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(scanRoute, async (c) =>
    c.json(
      await scanFloorCode({
        workspaceId: c.get("workspaceId"),
        code: c.req.valid("query").code,
        allowedOrigins: allowedOrigins(c.req.header("origin")),
      }),
      200,
    ),
  )
  .openapi(scanBinRoute, async (c) =>
    c.json(
      await floorBin(
        c.get("workspaceId"),
        c.req.valid("param").binId,
        await stockViewer(c),
      ),
      200,
    ),
  )
  .openapi(scanItemRoute, async (c) =>
    c.json(
      await floorItem(
        c.get("workspaceId"),
        c.req.valid("param").itemId,
        await stockViewer(c),
      ),
      200,
    ),
  );

export default inventoryCount;
