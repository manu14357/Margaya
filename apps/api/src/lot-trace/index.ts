import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { csvFile } from "../lot/csv-file";
import { requireLotsApp } from "../lot/platform";
import { LOT_NOT_FOUND, loadLotSummaries } from "../lot/queries";
import { lotReader } from "../lot/reader";
import { loadLotSettings } from "../lot/rules";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import {
  assertProjectPermission,
  probeProjectPermission,
} from "../utils/project-permission-probe";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  closeRecall,
  holdRecallLots,
  listRecalls,
  lookAgain,
  openRecall,
  previewRecall,
  RECALL_NOT_FOUND,
  recallDetail,
  recallRows,
  reopenRecall,
  updateRecall,
} from "./recalls";
import {
  openedRecallSchema,
  recallCountSchema,
  recallDetailSchema,
  recallListSchema,
  recallPreviewSchema,
  traceSchema,
} from "./response";
import {
  closeRecallBody,
  listRecallsQuery,
  openRecallBody,
  previewBody,
  recallParam,
  traceParam,
  traceQuery,
  updateRecallBody,
  workspaceParam,
} from "./schema";
import { TRACE_CSV_HEADERS, traceLot, traceRows } from "./trace";

// Where a lot came from, where it went, and recalls. Mounted under /api/lots
// (tag "Lots"). Paths: /{workspaceId}/trace…, /{workspaceId}/recalls….
//
// Reading needs lot:read; documents, partners and quantities also need
// stock:read, and a work order only shows to people who see its project.
// Everything else about recalls needs lot:recall.

const TAGS = ["Lots"];
const APP_OFF = "the Lots app is off in this workspace";

type Variables = BaseVariables & { workspaceId: string };

const guarded = (permission: Record<string, string[]>) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permission),
    requireLotsApp(),
  ] as const;
const READ = guarded({ lot: ["read"] });
const RECALL = guarded({ lot: ["read", "recall"] });

const noRead = errorResponse(
  `No workspace access, missing lot:read, or ${APP_OFF}`,
);
const noRecall = errorResponse(
  `No workspace access, missing lot:recall, or ${APP_OFF}`,
);
const noSuchRecall = errorResponse(RECALL_NOT_FOUND);
const csvResponse = {
  description: "The CSV file",
  content: { "text/csv": { schema: { type: "string" as const } } },
};
const jsonBody = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const traceRoute = createRoute({
  method: "get",
  operationId: "traceLot",
  path: "/{workspaceId}/trace/{lotId}",
  tags: TAGS,
  summary: "Trace a lot",
  description:
    "What a lot was made from and what it went into, step by step: through work orders, splits, merges and lots built into one named unit. Only lots are traced; material without lots ends the trace. It holds at most 20 steps and 500 lots each way, and `stopped` says when there is more. Needs lot:read.",
  middleware: [...READ] as const,
  request: { params: traceParam, query: traceQuery },
  responses: {
    200: jsonResponse("The trace", traceSchema),
    403: noRead,
    404: errorResponse(LOT_NOT_FOUND),
  },
});

const traceCsvRoute = createRoute({
  method: "get",
  operationId: "exportLotTrace",
  path: "/{workspaceId}/trace/{lotId}/csv",
  tags: TAGS,
  summary: "Export a lot's trace as CSV",
  description:
    "The same trace: one row per lot, and one per receipt or shipment it reaches. The header X-Margaya-Truncated is true when the trace stopped early. Needs lot:read.",
  middleware: [...READ] as const,
  request: { params: traceParam, query: traceQuery },
  responses: {
    200: csvResponse,
    403: noRead,
    404: errorResponse(LOT_NOT_FOUND),
  },
});

const previewRoute = createRoute({
  method: "post",
  operationId: "previewRecall",
  path: "/{workspaceId}/recalls/preview",
  tags: TAGS,
  summary: "See what a recall would reach",
  description:
    "Finds everything made from the suspect lots, what is left of it and who received it. Writes nothing. Needs lot:recall.",
  middleware: [...RECALL] as const,
  request: { params: workspaceParam, body: jsonBody(previewBody) },
  responses: {
    200: jsonResponse("What it would reach", recallPreviewSchema),
    403: noRecall,
    404: errorResponse(LOT_NOT_FOUND),
  },
});

const openRoute = createRoute({
  method: "post",
  operationId: "openRecall",
  path: "/{workspaceId}/recalls",
  tags: TAGS,
  summary: "Open a recall",
  description:
    "Records the suspect lots and everything made from them, puts them on hold unless `hold` is false, and creates a task to track the work. No stock is moved. Needs lot:recall, and task:create in the project.",
  middleware: [...RECALL] as const,
  request: { params: workspaceParam, body: jsonBody(openRecallBody) },
  responses: {
    201: jsonResponse("The recall", openedRecallSchema),
    400: errorResponse("No title or reason"),
    403: errorResponse(
      `Missing lot:recall, or task:create in the project, or ${APP_OFF}`,
    ),
    404: errorResponse("Unknown lot or project"),
  },
});

const listRoute = createRoute({
  method: "get",
  operationId: "listRecalls",
  path: "/{workspaceId}/recalls",
  tags: TAGS,
  summary: "List recalls",
  description:
    "Newest first, with how many lots each has and how many it still holds. Needs lot:read.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: listRecallsQuery },
  responses: {
    200: jsonResponse("A page of recalls", recallListSchema),
    400: errorResponse("An invalid cursor"),
    403: noRead,
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getRecall",
  path: "/{workspaceId}/recalls/{recallId}",
  tags: TAGS,
  summary: "Get a recall",
  description:
    "The lots as found when it was opened, where what is left of them is, and who received them. `newLots` counts lots made since. Needs lot:read.",
  middleware: [...READ] as const,
  request: { params: recallParam },
  responses: {
    200: jsonResponse("The recall", recallDetailSchema),
    403: noRead,
    404: noSuchRecall,
  },
});

const recallCsvRoute = createRoute({
  method: "get",
  operationId: "exportRecall",
  path: "/{workspaceId}/recalls/{recallId}/csv",
  tags: TAGS,
  summary: "Export a recall as CSV",
  description:
    "Every lot of the recall and every shipment of them. Needs lot:read.",
  middleware: [...READ] as const,
  request: { params: recallParam },
  responses: { 200: csvResponse, 403: noRead, 404: noSuchRecall },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateRecall",
  path: "/{workspaceId}/recalls/{recallId}",
  tags: TAGS,
  summary: "Change a recall's title or reason",
  description: "While it is open. Needs lot:recall.",
  middleware: [...RECALL] as const,
  request: { params: recallParam, body: jsonBody(updateRecallBody) },
  responses: {
    200: jsonResponse("The recall", recallDetailSchema),
    403: noRecall,
    404: noSuchRecall,
    409: errorResponse("The recall is closed"),
  },
});

const againRoute = createRoute({
  method: "post",
  operationId: "refreshRecall",
  path: "/{workspaceId}/recalls/{recallId}/look-again",
  tags: TAGS,
  summary: "Add lots made since",
  description:
    "Traces the suspect lots again and adds what is new, on hold when the recall holds the others. Needs lot:recall.",
  middleware: [...RECALL] as const,
  request: { params: recallParam },
  responses: {
    200: jsonResponse("How many lots were added", recallCountSchema),
    403: noRecall,
    404: noSuchRecall,
    409: errorResponse("The recall is closed"),
  },
});

const holdRoute = createRoute({
  method: "post",
  operationId: "holdRecallLots",
  path: "/{workspaceId}/recalls/{recallId}/hold",
  tags: TAGS,
  summary: "Hold every lot of a recall",
  description: "Lots this recall holds already stay so. Needs lot:recall.",
  middleware: [...RECALL] as const,
  request: { params: recallParam },
  responses: {
    200: jsonResponse("How many lots were put on hold", recallCountSchema),
    403: noRecall,
    404: noSuchRecall,
    409: errorResponse("The recall is closed"),
  },
});

const closeRoute = createRoute({
  method: "post",
  operationId: "closeRecall",
  path: "/{workspaceId}/recalls/{recallId}/close",
  tags: TAGS,
  summary: "Close a recall",
  description:
    "Optionally releases the holds it made; other holds stay. Needs lot:recall.",
  middleware: [...RECALL] as const,
  request: { params: recallParam, body: jsonBody(closeRecallBody) },
  responses: {
    200: jsonResponse("The recall", recallDetailSchema),
    403: noRecall,
    404: noSuchRecall,
    409: errorResponse("The recall is closed already"),
  },
});

const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenRecall",
  path: "/{workspaceId}/recalls/{recallId}/reopen",
  tags: TAGS,
  summary: "Open a closed recall again",
  description: "Holds that were released stay released. Needs lot:recall.",
  middleware: [...RECALL] as const,
  request: { params: recallParam },
  responses: {
    200: jsonResponse("The recall", recallDetailSchema),
    403: noRecall,
    404: noSuchRecall,
    409: errorResponse("The recall is open"),
  },
});

const callOf = (c: Context, recallId: string) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
  recallId,
});
const detail = async (c: Context, recallId: string) =>
  recallDetail(await lotReader(c), recallId);

const TASKS = { task: ["create"] };

/**
 * The project of the new task. One that was asked for must allow it; the
 * settings' one is used only where it does, so a recall is never refused
 * because of a default.
 */
async function taskProject(
  c: Context,
  asked: string | null | undefined,
): Promise<string | null> {
  if (asked === null) return null;
  if (asked) {
    await assertProjectPermission(c, asked, TASKS, {
      notFound: "Project not found",
      forbidden: "Missing task:create permission in the project",
    });
    return asked;
  }
  const { recallProjectId } = await loadLotSettings(db, c.get("workspaceId"));
  return recallProjectId &&
    (await probeProjectPermission(c, recallProjectId, TASKS)) === "ok"
    ? recallProjectId
    : null;
}

const lotTrace = apiRouter<Variables>()
  .openapi(traceRoute, async (c) =>
    c.json(
      await traceLot(
        await lotReader(c),
        c.req.valid("param").lotId,
        c.req.valid("query"),
      ),
      200,
    ),
  )
  .openapi(traceCsvRoute, async (c) => {
    const { lotId } = c.req.valid("param");
    const reader = await lotReader(c);
    const trace = await traceLot(reader, lotId, c.req.valid("query"));
    const lot = (await loadLotSummaries(db, reader, [lotId])).get(lotId);
    if (!lot) throw new HTTPException(404, { message: LOT_NOT_FOUND });
    const parts = [trace.up, trace.down];
    return csvFile(
      `trace-${lot.number}`,
      [
        [...TRACE_CSV_HEADERS],
        ...(trace.up ? traceRows("up", trace.up) : []),
        ...(trace.down ? traceRows("down", trace.down) : []),
      ],
      parts.some((part) => part && (part.stopped || part.documentsCut)),
    );
  })
  .openapi(previewRoute, async (c) =>
    c.json(
      await previewRecall(await lotReader(c), c.req.valid("json").lotIds),
      200,
    ),
  )
  .openapi(openRoute, async (c) => {
    const { projectId, ...body } = c.req.valid("json");
    return c.json(
      await openRecall({
        ...body,
        projectId: await taskProject(c, projectId),
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
      }),
      201,
    );
  })
  .openapi(listRoute, async (c) =>
    c.json(await listRecalls(c.get("workspaceId"), c.req.valid("query")), 200),
  )
  .openapi(getRoute, async (c) =>
    c.json(await detail(c, c.req.valid("param").recallId), 200),
  )
  .openapi(recallCsvRoute, async (c) => {
    const { number, rows } = await recallRows(
      await lotReader(c),
      c.req.valid("param").recallId,
    );
    return csvFile(number, rows, false);
  })
  .openapi(updateRoute, async (c) => {
    const { recallId } = c.req.valid("param");
    await updateRecall(callOf(c, recallId), c.req.valid("json"));
    return c.json(await detail(c, recallId), 200);
  })
  .openapi(againRoute, async (c) => {
    const { added } = await lookAgain(callOf(c, c.req.valid("param").recallId));
    return c.json({ lots: added }, 200);
  })
  .openapi(holdRoute, async (c) => {
    const { held } = await holdRecallLots(
      callOf(c, c.req.valid("param").recallId),
    );
    return c.json({ lots: held }, 200);
  })
  .openapi(closeRoute, async (c) => {
    const { recallId } = c.req.valid("param");
    await closeRecall(callOf(c, recallId), c.req.valid("json"));
    return c.json(await detail(c, recallId), 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { recallId } = c.req.valid("param");
    await reopenRecall(callOf(c, recallId));
    return c.json(await detail(c, recallId), 200);
  });

export default lotTrace;
