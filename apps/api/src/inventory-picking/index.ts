import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { currentRequestApiKey } from "../api-key/scope";
import db from "../database";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  taskTable,
  workOrderTable,
} from "../database/schema";
import { requireInventoryApp } from "../inventory/platform";
import { stockViewer } from "../inventory-count/access";
import { refusedMove } from "../inventory-count/floor";
import { getDocument } from "../inventory-document/queries";
import { documentSchema } from "../inventory-document/response";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { isProductionAppOn } from "../production/platform";
import { requestHiddenProjectIds } from "../project/visibility";
import { loadWorkspaceTask, TASK_NOT_FOUND } from "../record-link/service";
import { preflightResponses } from "../utils/posting";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { createPickingList as createOrderPickingList } from "../work-order-material/picking";
import {
  assignPickingBody,
  createPickingBody,
  listParam,
  listPickingQuery,
  pickingCreatedSchema,
  pickingLineParam,
  pickingListSchema,
  pickingParam,
  pickLineBody,
} from "./schema";
import {
  assignPickingList,
  createTaskPickingList,
  findPickingList,
  listPickingLists,
  PICKING_NOT_FOUND,
  setAssignee,
  setPickingLine,
} from "./service";
import "./pdf";

// Picking lists (tag "Inventory"), mounted under /inventory with the stock
// documents: a picking list is a transfer draft with purpose "picking", read
// and posted through the document routes too. Reading needs stock:read,
// everything else stock:move. Lists of tasks in projects you can't see are
// not listed and answer 404.

type Variables = BaseVariables & { workspaceId: string };
const TAGS = ["Inventory"];

type Permissions = Parameters<typeof requireWorkspacePermission>[0];
const READ = { stock: ["read"] } satisfies Permissions;
const MOVE = { stock: ["read", "move"] } satisfies Permissions;
const inWorkspace = (permissions: Permissions) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permissions),
    requireInventoryApp(),
  ] as const;

const denied = {
  403: errorResponse(
    "Missing permission, or the Inventory app is off (code APP_DISABLED)",
  ),
};
const missing = { 404: errorResponse(PICKING_NOT_FOUND) };

const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const listRoute = createRoute({
  method: "get",
  operationId: "listPickingLists",
  path: "/{workspaceId}/picking-lists",
  tags: TAGS,
  summary: "List picking lists",
  description:
    "The picking board: open lists (to pick, being picked) oldest first, or those finished in the last 14 days. Each has its task or work order, who picks it and how many lines are picked, short or not found. At most 200. Needs stock:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: listParam, query: listPickingQuery },
  responses: {
    200: jsonResponse("The picking lists", pickingListSchema),
    400: errorResponse("An invalid filter"),
    ...denied,
  },
});

const createRoutePicking = createRoute({
  method: "post",
  operationId: "createPickingList",
  path: "/{workspaceId}/picking-lists",
  tags: TAGS,
  summary: "Create a picking list for a work order or a task",
  description:
    "For a work order's task: what the order still needs, as its own picking-list route makes it (needs work_order:read and the Production app too). For any other task: its items with a quantity, from wherever they are at the bin's site to the bin. Items there isn't enough of are listed in `short`. Needs stock:move.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: listParam, body: json(createPickingBody) },
  responses: {
    201: jsonResponse("The new picking list", pickingCreatedSchema),
    400: errorResponse("An invalid body, location or assignee"),
    ...denied,
    404: errorResponse(TASK_NOT_FOUND),
    422: errorResponse("Nothing to pick"),
  },
});

const assignRoute = createRoute({
  method: "patch",
  operationId: "assignPickingList",
  path: "/{workspaceId}/picking-lists/{documentId}",
  tags: TAGS,
  summary: "Assign a picking list",
  description:
    "Sets who picks the list, or nobody (null). Only while it is open. Needs stock:move.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: pickingParam, body: json(assignPickingBody) },
  responses: {
    200: jsonResponse("The picking list as a stock document", documentSchema),
    400: errorResponse("Not a member of this workspace"),
    ...denied,
    ...missing,
    409: errorResponse("The list is finished"),
  },
});

// The floor's picking screen, on a shared device too: one picking list,
// never another stock document (a device opens no documents).
const getRoute = createRoute({
  method: "get",
  operationId: "getPickingList",
  path: "/{workspaceId}/picking-lists/{documentId}",
  tags: TAGS,
  summary: "Get a picking list",
  description:
    "One picking list as a stock document, with each line's pick state. Other stock documents answer 404. Needs stock:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: pickingParam },
  responses: {
    200: jsonResponse("The picking list as a stock document", documentSchema),
    ...denied,
    ...missing,
  },
});

const lineRoute = createRoute({
  method: "put",
  operationId: "setPickingListLine",
  path: "/{workspaceId}/picking-lists/{documentId}/lines/{lineId}",
  tags: TAGS,
  summary: "Record what was picked on a line",
  description:
    "One line at a time, safe to send again. picked moves all of the line; short moves `quantity` and keeps the rest as its own line marked not found; no_stock moves nothing and marks the line; to_pick takes a mark away. A line that moved stays picked when the same request comes again; take it back with the document's undo route. When every line moved the list is posted; otherwise finish it with the document's finish route, which drops what never moved. Needs stock:move.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: pickingLineParam, body: json(pickLineBody) },
  responses: {
    200: jsonResponse("The picking list as a stock document", documentSchema),
    400: errorResponse("An invalid quantity, location or lots"),
    ...denied,
    404: errorResponse("Picking list or line not found"),
    ...preflightResponses,
  },
});

const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

async function view(c: Context, documentId: string) {
  const can = await workspacePermissionChecker(c);
  // A shared device only picks: it reads the list here and nowhere else, so
  // it gets no document actions it could never call, and never what a place
  // holds, which a blind count may be covering.
  const onDevice = Boolean(currentRequestApiKey()?.sharedDevice);
  const document = await getDocument(callerOf(c).workspaceId, documentId, {
    rights: onDevice
      ? { move: false, adjust: false }
      : { move: can({ stock: ["move"] }), adjust: can({ stock: ["adjust"] }) },
    hiddenProjectIds: await requestHiddenProjectIds(c),
  });
  if (!onDevice) return document;
  return {
    ...document,
    lines: document.lines.map((line) => ({
      ...line,
      onHand: null,
      lots: line.lots.map((lot) => ({ ...lot, onHand: null })),
    })),
  };
}

/**
 * 404 for a list the caller can't see, 403 where their project role moves no
 * stock: the route's guard only knew the workspace role.
 */
async function assertMayPick(c: Context, documentId: string) {
  const { taskId } = await findPickingList(
    callerOf(c).workspaceId,
    documentId,
    await requestHiddenProjectIds(c),
  );
  if (!taskId) return;
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!task) return;
  await assertProjectPermission(
    c,
    task.projectId,
    { stock: ["move"] },
    { notFound: PICKING_NOT_FOUND, forbidden: "Insufficient permissions" },
  );
}

/** A refused pick says what the place holds only to someone who may know. */
async function refusedPick(
  c: Context,
  documentId: string,
  lineId: string,
  fromBinId: string | null | undefined,
  error: unknown,
) {
  const [line] = await db
    .select({
      itemId: inventoryDocumentLineTable.itemId,
      fromBinId: inventoryDocumentLineTable.fromBinId,
      siteId: inventoryDocumentTable.siteId,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentLineTable.id, lineId),
        eq(inventoryDocumentLineTable.documentId, documentId),
        eq(inventoryDocumentTable.workspaceId, callerOf(c).workspaceId),
      ),
    );
  if (!line?.itemId || !line.siteId) return error;
  return refusedMove(
    callerOf(c).workspaceId,
    await stockViewer(c),
    {
      itemId: line.itemId,
      siteId: line.siteId,
      fromBinId: fromBinId === undefined ? line.fromBinId : fromBinId,
    },
    error,
  );
}

const pickingRoutes = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { state, assignee, siteId } = c.req.valid("query");
    return c.json(
      await listPickingLists({
        workspaceId: callerOf(c).workspaceId,
        hiddenProjectIds: await requestHiddenProjectIds(c),
        state,
        assigneeId: assignee === "me" ? callerOf(c).userId : assignee,
        siteId,
      }),
      200,
    );
  })
  .openapi(createRoutePicking, async (c) => {
    const caller = callerOf(c);
    const body = c.req.valid("json");
    const hidden = await requestHiddenProjectIds(c);
    const task = await loadWorkspaceTask(db, caller.workspaceId, body.taskId);
    if (!task || hidden.includes(task.projectId)) {
      throw new HTTPException(404, { message: TASK_NOT_FOUND });
    }
    const [order] = await db
      .select({ id: workOrderTable.id })
      .from(workOrderTable)
      .where(eq(workOrderTable.taskId, task.id))
      .limit(1);
    // The route's guard ran before the project was known, and a project role
    // can hold less than the workspace role.
    await assertProjectPermission(
      c,
      task.projectId,
      { stock: ["move"], ...(order ? { work_order: ["read"] } : {}) },
      { notFound: TASK_NOT_FOUND, forbidden: "Insufficient permissions" },
    );
    if (order) {
      if (!(await isProductionAppOn(caller.workspaceId))) {
        throw new HTTPException(403, { message: "Insufficient permissions" });
      }
      const made = await createOrderPickingList({
        ...caller,
        orderId: order.id,
        toBinId: body.toBinId,
        operationId: body.operationId,
        idempotencyKey: body.idempotencyKey,
      });
      if (body.assigneeId) {
        await setAssignee(caller.workspaceId, made.documentId, body.assigneeId);
      }
      return c.json(made, 201);
    }
    if (!body.toBinId) {
      throw new HTTPException(400, {
        message: "toBinId: choose where the items go",
      });
    }
    return c.json(
      await createTaskPickingList({
        ...caller,
        taskId: task.id,
        toBinId: body.toBinId,
        assigneeId: body.assigneeId,
        idempotencyKey: body.idempotencyKey,
      }),
      201,
    );
  })
  .openapi(assignRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayPick(c, documentId);
    await assignPickingList({
      ...callerOf(c),
      documentId,
      assigneeId: c.req.valid("json").assigneeId,
      hiddenProjectIds: await requestHiddenProjectIds(c),
    });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(getRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await findPickingList(
      callerOf(c).workspaceId,
      documentId,
      await requestHiddenProjectIds(c),
    );
    return c.json(await view(c, documentId), 200);
  })
  .openapi(lineRoute, async (c) => {
    const { documentId, lineId } = c.req.valid("param");
    const body = c.req.valid("json");
    await assertMayPick(c, documentId);
    try {
      await setPickingLine({
        ...callerOf(c),
        documentId,
        lineId,
        pick:
          body.result === "short"
            ? { result: "short", quantity: body.quantity ?? "0" }
            : { result: body.result },
        fromBinId: body.fromBinId,
        lots: body.lots,
        idempotencyKey: body.idempotencyKey,
        acknowledgedWarnings: body.acknowledgedWarnings,
        hiddenProjectIds: await requestHiddenProjectIds(c),
      });
    } catch (error) {
      throw await refusedPick(c, documentId, lineId, body.fromBinId, error);
    }
    return c.json(await view(c, documentId), 200);
  });

export default pickingRoutes;
