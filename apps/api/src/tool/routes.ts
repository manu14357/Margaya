import type { Context } from "hono";
import { recordAccess } from "../maintenance/access";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireWorkspaceApp } from "../workspace-app/gate";
import { overrideToolLife, recordToolUses, resetToolLife } from "./life";
import {
  toolDeletedSchema,
  toolDetailSchema,
  toolListSchema,
} from "./response";
import {
  checkInBody,
  checkOutBody,
  createToolBody,
  listToolsQuery,
  overrideLifeBody,
  recordUsesBody,
  resetLifeBody,
  toolParam,
  updateToolBody,
  workspaceParam,
} from "./schema";
import {
  checkInTool,
  checkOutTool,
  createTool,
  deleteTool,
  listTools,
  listToolsOut,
  loadTool,
  type ToolRow,
  toolDetail,
  updateTool,
} from "./service";
import { TOOL_NOT_FOUND } from "./types";

// The tool crib (tag "Maintenance: tools"), under /maintenance. Reading
// needs tool:read, adding and changing tools tool:update, handing them out,
// taking them back and counting uses tool:issue; resetting a tool's life
// and allowing it past its limit tool:update. Every route needs the
// Maintenance app on. Responses carry no cost.

const TAGS = ["Maintenance: tools"];
const app = requireWorkspaceApp(MAINTENANCE_APP_KEY);
const APP_OFF = "or the Maintenance app is off in this workspace";

type Variables = BaseVariables & {
  workspaceId: string;
  tool: ToolRow;
};

const toolAccess = recordAccess("tool", loadTool, TOOL_NOT_FOUND);
const onWorkspace = (action: "read" | "update" | "issue") => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ tool: [action] }),
  app,
];
const onTool = (action: "read" | "update" | "issue") => [
  toolAccess,
  requireWorkspacePermission({ tool: [action] }),
  app,
];
const denied = (action: string) =>
  errorResponse(`Missing tool:${action}, ${APP_OFF}`);
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});

const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

const listRoute = createRoute({
  method: "get",
  operationId: "listTools",
  path: "/workspace/{workspaceId}/tools",
  tags: TAGS,
  summary: "List tools",
  description:
    "Active tools by default, with who has each one now and whether it is overdue. Filters: text (name, number, serial), status, state (in, out, overdue) and the member holding it. At most 500. Needs tool:read.",
  middleware: onWorkspace("read"),
  request: { params: workspaceParam, query: listToolsQuery },
  responses: {
    200: jsonResponse("The tools", toolListSchema),
    403: denied("read"),
  },
});

const outRoute = createRoute({
  method: "get",
  operationId: "listToolsOut",
  path: "/workspace/{workspaceId}/tools/out",
  tags: TAGS,
  summary: "Who has which tool",
  description:
    "Every tool out now, whatever its status, the earliest due back first. Needs tool:read.",
  middleware: onWorkspace("read"),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The tools out", toolListSchema),
    403: denied("read"),
  },
});

const createToolRoute = createRoute({
  method: "post",
  operationId: "createTool",
  path: "/workspace/{workspaceId}/tools",
  tags: TAGS,
  summary: "Add a tool",
  description:
    "Adds a tool with the next tool number (TL-0001 by default). A serial number is unique in the workspace. Link an item of kind tool to say what kind it is, and a gauge when the tool is one. Needs tool:update.",
  middleware: onWorkspace("update"),
  request: { params: workspaceParam, body: json(createToolBody) },
  responses: {
    201: jsonResponse("The tool", toolDetailSchema),
    400: errorResponse("An invalid field, or an item, gauge or site not found"),
    403: denied("update"),
    409: errorResponse("Another tool already has this serial number"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getTool",
  path: "/tools/{id}",
  tags: TAGS,
  summary: "Get a tool",
  description:
    "A tool with who has it and its last 100 hand-outs. Needs tool:read.",
  middleware: onTool("read"),
  request: { params: toolParam },
  responses: {
    200: jsonResponse("The tool", toolDetailSchema),
    403: denied("read"),
    404: errorResponse(TOOL_NOT_FOUND),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateTool",
  path: "/tools/{id}",
  tags: TAGS,
  summary: "Change a tool",
  description:
    "Changes the fields sent. Status lost or retired needs the tool in; active brings a lost or retired tool back. Needs tool:update.",
  middleware: onTool("update"),
  request: { params: toolParam, body: json(updateToolBody) },
  responses: {
    200: jsonResponse("The tool", toolDetailSchema),
    400: errorResponse("An invalid field, or an item, gauge or site not found"),
    403: denied("update"),
    404: errorResponse(TOOL_NOT_FOUND),
    409: errorResponse(
      "Another tool has this serial number, or the tool is out",
    ),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteTool",
  path: "/tools/{id}",
  tags: TAGS,
  summary: "Delete a tool",
  description:
    "Deletes a tool that was never handed out. One with a history is refused (409): retire it instead. Needs tool:update.",
  middleware: onTool("update"),
  request: { params: toolParam },
  responses: {
    200: jsonResponse("The deleted tool", toolDeletedSchema),
    403: denied("update"),
    404: errorResponse(TOOL_NOT_FOUND),
    409: errorResponse("The tool has been handed out before"),
  },
});

const checkOutRoute = createRoute({
  method: "post",
  operationId: "checkOutTool",
  path: "/tools/{id}/check-out",
  tags: TAGS,
  summary: "Hand a tool out",
  description:
    "Hands the tool to a member, a contractor or an open work order, with an optional due-back time. Refused while it is out (409), lost or retired, at its life limit (until reset or allowed past it), or when the gauge it stands for is out of calibration (422). Needs tool:issue.",
  middleware: onTool("issue"),
  request: { params: toolParam, body: json(checkOutBody) },
  responses: {
    200: jsonResponse("The tool", toolDetailSchema),
    400: errorResponse("An invalid field, or the holder was not found"),
    403: denied("issue"),
    404: errorResponse(TOOL_NOT_FOUND),
    409: errorResponse("The tool is already out"),
    422: errorResponse(
      "The tool is lost or retired, at its life limit, or its gauge is out of calibration",
    ),
  },
});

const checkInRoute = createRoute({
  method: "post",
  operationId: "checkInTool",
  path: "/tools/{id}/check-in",
  tags: TAGS,
  summary: "Take a tool back",
  description:
    "Takes the tool back into the crib, with an optional note on its condition. Needs tool:issue.",
  middleware: onTool("issue"),
  request: { params: toolParam, body: json(checkInBody) },
  responses: {
    200: jsonResponse("The tool", toolDetailSchema),
    403: denied("issue"),
    404: errorResponse(TOOL_NOT_FOUND),
    409: errorResponse("The tool is not out"),
  },
});

const usesRoute = createRoute({
  method: "post",
  operationId: "recordToolUses",
  path: "/tools/{id}/uses",
  tags: TAGS,
  summary: "Count a tool's uses",
  description:
    "Adds uses (cycles, pieces) to the tool's life count by hand; a negative number corrects a miscount. Uses are also counted on their own from the pieces an operation reports while the tool is out to its work order and named on the operation. At 90 % of the limit the people who manage tools get one notice. Needs tool:issue; a correction that brings a tool at its limit back below it needs tool:update.",
  middleware: onTool("issue"),
  request: { params: toolParam, body: json(recordUsesBody) },
  responses: {
    200: jsonResponse("The tool", toolDetailSchema),
    400: errorResponse("No uses counted"),
    403: errorResponse(
      `Missing tool:issue, or tool:update to count back below the limit, ${APP_OFF}`,
    ),
    404: errorResponse(TOOL_NOT_FOUND),
  },
});

const resetLifeRoute = createRoute({
  method: "post",
  operationId: "resetToolLife",
  path: "/tools/{id}/life/reset",
  tags: TAGS,
  summary: "Reset a tool's life",
  description:
    "After regrinding or replacing: the count starts again from zero, kept in the life log with the count before and a note. Ends an override. Needs tool:update.",
  middleware: onTool("update"),
  request: { params: toolParam, body: json(resetLifeBody) },
  responses: {
    200: jsonResponse("The tool", toolDetailSchema),
    403: denied("update"),
    404: errorResponse(TOOL_NOT_FOUND),
  },
});

const overrideLifeRoute = createRoute({
  method: "post",
  operationId: "overrideToolLife",
  path: "/tools/{id}/life/override",
  tags: TAGS,
  summary: "Allow a tool past its life limit",
  description:
    "Lets a tool at its life limit be handed out again until its life is reset, with the reason kept in the life log and the audit log. Needs tool:update.",
  middleware: onTool("update"),
  request: { params: toolParam, body: json(overrideLifeBody) },
  responses: {
    200: jsonResponse("The tool", toolDetailSchema),
    400: errorResponse("No reason given"),
    403: denied("update"),
    404: errorResponse(TOOL_NOT_FOUND),
    409: errorResponse("The tool is not at its life limit"),
  },
});

const detailOf = async (c: Context, id: string) => {
  const tool = await loadTool(id);
  if (!tool) throw new Error("The tool went missing");
  return toolDetail(tool, await requestHiddenProjectIds(c));
};

const toolRoutes = apiRouter<Variables>()
  .openapi(outRoute, async (c) =>
    c.json(
      await listToolsOut(
        c.get("workspaceId"),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(listRoute, async (c) =>
    c.json(
      await listTools(
        c.get("workspaceId"),
        c.req.valid("query"),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(createToolRoute, async (c) => {
    const tool = await createTool(callerOf(c), c.req.valid("json"));
    return c.json(await detailOf(c, tool.id), 201);
  })
  .openapi(getRoute, async (c) =>
    c.json(
      await toolDetail(c.get("tool"), await requestHiddenProjectIds(c)),
      200,
    ),
  )
  .openapi(updateRoute, async (c) => {
    await updateTool(callerOf(c), c.get("tool"), c.req.valid("json"));
    return c.json(await detailOf(c, c.get("tool").id), 200);
  })
  .openapi(deleteRoute, async (c) =>
    c.json(await deleteTool(callerOf(c), c.get("tool")), 200),
  )
  .openapi(checkOutRoute, async (c) => {
    await checkOutTool(
      callerOf(c),
      c.get("tool"),
      c.req.valid("json"),
      await requestHiddenProjectIds(c),
    );
    return c.json(await detailOf(c, c.get("tool").id), 200);
  })
  .openapi(checkInRoute, async (c) => {
    await checkInTool(callerOf(c), c.get("tool"), c.req.valid("json"));
    return c.json(await detailOf(c, c.get("tool").id), 200);
  })
  .openapi(usesRoute, async (c) => {
    await recordToolUses(
      callerOf(c),
      c.get("tool"),
      c.req.valid("json"),
      await hasWorkspacePermission(c, { tool: ["update"] }),
    );
    return c.json(await detailOf(c, c.get("tool").id), 200);
  })
  .openapi(resetLifeRoute, async (c) => {
    await resetToolLife(callerOf(c), c.get("tool"), c.req.valid("json"));
    return c.json(await detailOf(c, c.get("tool").id), 200);
  })
  .openapi(overrideLifeRoute, async (c) => {
    await overrideToolLife(callerOf(c), c.get("tool"), c.req.valid("json"));
    return c.json(await detailOf(c, c.get("tool").id), 200);
  });

export default toolRoutes;
