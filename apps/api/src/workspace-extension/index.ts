import { and, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable, taskTable } from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { assertProjectPermission } from "../utils/project-permission-probe";
import { requireUserSession } from "../utils/require-user-session";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  availableExtensionListSchema,
  deletedWorkspaceExtensionSchema,
  extensionLaunchSchema,
  workspaceExtensionListSchema,
  workspaceExtensionSchema,
  workspaceExtensionWithSecretSchema,
} from "./response";
import {
  availableExtensionsQuery,
  createExtensionBody,
  extensionParam,
  extensionWorkspaceParam,
  launchExtensionBody,
  updateExtensionBody,
} from "./schema";
import {
  availableExtensions,
  createExtension,
  deleteExtension,
  launchablePlacement,
  launchExtension,
  listExtensions,
  rotateExtensionSecret,
  updateExtension,
} from "./service";
import "./subscribers";

// Extensions (Settings → Extensions). Chained onto the module help router,
// so mounted under /workspace. Managing them needs workspace:manage_settings
// and, for changes, a signed-in session;
// members list and open the ones they may see (workspace:read, plus the
// extension's own permission when it names one). Opening one in a project
// or on a task checks that project or task like any read: hidden is 404.

const TAGS = ["Apps"];
const manage = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ workspace: ["manage_settings"] }),
] as const;
// Changes mint signing secrets and put a page in front of everyone, so they
// need a signed-in session, as OAuth apps do: no API keys or app tokens.
const change = [...manage, requireUserSession] as const;
const read = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ workspace: ["read"] }),
] as const;

const ABOUT =
  "An extension is one of the workspace's own small apps: a tab on every project (project_tab) or a button in a task's details (task_button) that opens its page in a sandboxed frame. The frame gets a signed context token (HS256, the extension's own secret, five minutes) naming the person, workspace, project and task by id, and nothing else. Margaya never fetches the page itself.";

const listRoute = createRoute({
  method: "get",
  operationId: "listWorkspaceExtensions",
  path: "/{workspaceId}/extensions",
  tags: TAGS,
  summary: "List workspace extensions",
  description: `Every extension, with the last four characters of its secret. Needs workspace:manage_settings. ${ABOUT}`,
  middleware: [...manage] as const,
  request: { params: extensionWorkspaceParam },
  responses: {
    200: jsonResponse("The extensions", workspaceExtensionListSchema),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const availableRoute = createRoute({
  method: "get",
  operationId: "listAvailableWorkspaceExtensions",
  path: "/{workspaceId}/extensions/available",
  tags: TAGS,
  summary: "List the extensions you can open",
  description:
    "The extensions of one placement that are on and that you may see. Needs workspace:read, plus the extension's own permission when it names one.",
  middleware: [...read] as const,
  request: { params: extensionWorkspaceParam, query: availableExtensionsQuery },
  responses: {
    200: jsonResponse("The extensions", availableExtensionListSchema),
    403: errorResponse("No workspace access, or missing workspace:read"),
  },
});

const createExtensionRoute = createRoute({
  method: "post",
  operationId: "createWorkspaceExtension",
  path: "/{workspaceId}/extensions",
  tags: TAGS,
  summary: "Add a workspace extension",
  description: `Adds an extension, on at once, and returns its signing secret once. At most 50 per workspace. Needs workspace:manage_settings and a signed-in session. ${ABOUT}`,
  middleware: [...change] as const,
  request: {
    params: extensionWorkspaceParam,
    body: {
      required: true,
      content: { "application/json": { schema: createExtensionBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "The extension and its secret",
      workspaceExtensionWithSecretSchema,
    ),
    400: errorResponse("An address or permission that can't be used"),
    422: errorResponse("The workspace has the most extensions it can have"),
    403: errorResponse(
      "No workspace access, missing workspace:manage_settings, or not a signed-in session",
    ),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateWorkspaceExtension",
  path: "/{workspaceId}/extensions/{extensionId}",
  tags: TAGS,
  summary: "Change or turn off a workspace extension",
  description:
    "Changes its name, address, placement or permission, or turns it on or off with `enabled`. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...change] as const,
  request: {
    params: extensionParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateExtensionBody } },
    },
  },
  responses: {
    200: jsonResponse("The extension", workspaceExtensionSchema),
    400: errorResponse("An address or permission that can't be used"),
    403: errorResponse(
      "No workspace access, missing workspace:manage_settings, or not a signed-in session",
    ),
    404: errorResponse("Extension not found"),
  },
});

const rotateRoute = createRoute({
  method: "post",
  operationId: "rotateWorkspaceExtensionSecret",
  path: "/{workspaceId}/extensions/{extensionId}/secret",
  tags: TAGS,
  summary: "Replace an extension's signing secret",
  description:
    "Makes a new secret, shown once; tokens are signed with it from now on. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...change] as const,
  request: { params: extensionParam },
  responses: {
    200: jsonResponse(
      "The extension and its new secret",
      workspaceExtensionWithSecretSchema,
    ),
    403: errorResponse(
      "No workspace access, missing workspace:manage_settings, or not a signed-in session",
    ),
    404: errorResponse("Extension not found"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteWorkspaceExtension",
  path: "/{workspaceId}/extensions/{extensionId}",
  tags: TAGS,
  summary: "Remove a workspace extension",
  description: "Needs workspace:manage_settings and a signed-in session.",
  middleware: [...change] as const,
  request: { params: extensionParam },
  responses: {
    200: jsonResponse("The removed extension", deletedWorkspaceExtensionSchema),
    403: errorResponse(
      "No workspace access, missing workspace:manage_settings, or not a signed-in session",
    ),
    404: errorResponse("Extension not found"),
  },
});

const launchRoute = createRoute({
  method: "post",
  operationId: "launchWorkspaceExtension",
  path: "/{workspaceId}/extensions/{extensionId}/launch",
  tags: TAGS,
  summary: "Open an extension",
  description:
    "The frame's address and a fresh signed context token. A project tab needs projectId and project:read there, a task button taskId and task:read; a hidden project or task, or an extension that is off or not for you, answers 404. Needs workspace:read.",
  middleware: [...read] as const,
  request: {
    params: extensionParam,
    body: {
      required: true,
      content: { "application/json": { schema: launchExtensionBody } },
    },
  },
  responses: {
    200: jsonResponse("Where to open it, and the token", extensionLaunchSchema),
    400: errorResponse("The project or task is missing"),
    403: errorResponse("No workspace access, or missing workspace:read"),
    404: errorResponse("Extension, project or task not found"),
  },
});

const may = (c: Context) => (permission: Record<string, string[]>) =>
  hasWorkspacePermission(c, permission);

const NOT_FOUND = { notFound: "Not found", forbidden: "Not found" };

/** The launch context, checked like a read: hidden or not allowed is 404. */
async function launchContext(
  c: Context,
  workspaceId: string,
  placement: string,
  body: { projectId?: string; taskId?: string },
) {
  if (placement === "project_tab") {
    if (!body.projectId) {
      throw new HTTPException(400, { message: "projectId is required" });
    }
    // Only this workspace's projects: a person in two workspaces must not
    // hand one workspace's extension a project of the other.
    const [project] = await db
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.id, body.projectId),
          eq(projectTable.workspaceId, workspaceId),
          isNull(projectTable.deletedAt),
        ),
      )
      .limit(1);
    if (!project) throw new HTTPException(404, { message: "Not found" });
    await assertProjectPermission(
      c,
      body.projectId,
      { project: ["read"] },
      NOT_FOUND,
    ).catch((error: unknown) => {
      throw error instanceof HTTPException && error.status === 403
        ? new HTTPException(404, { message: "Not found" })
        : error;
    });
    return { projectId: body.projectId, taskId: null };
  }
  if (!body.taskId) {
    throw new HTTPException(400, { message: "taskId is required" });
  }
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(taskTable.id, body.taskId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  if (!task) throw new HTTPException(404, { message: "Not found" });
  await assertProjectPermission(
    c,
    task.projectId,
    { task: ["read"] },
    NOT_FOUND,
  ).catch((error: unknown) => {
    throw error instanceof HTTPException && error.status === 403
      ? new HTTPException(404, { message: "Not found" })
      : error;
  });
  return { projectId: task.projectId, taskId: body.taskId };
}

const workspaceExtensions = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listRoute, async (c) =>
    c.json(
      { extensions: await listExtensions(c.req.valid("param").workspaceId) },
      200,
    ),
  )
  // A literal path before the {extensionId} routes.
  .openapi(availableRoute, async (c) =>
    c.json(
      {
        extensions: await availableExtensions(
          c.req.valid("param").workspaceId,
          c.req.valid("query").placement,
          may(c),
        ),
      },
      200,
    ),
  )
  .openapi(createExtensionRoute, async (c) =>
    c.json(
      await createExtension({
        workspaceId: c.req.valid("param").workspaceId,
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(updateRoute, async (c) => {
    const { workspaceId, extensionId } = c.req.valid("param");
    return c.json(
      await updateExtension({
        workspaceId,
        extensionId,
        userId: c.get("userId"),
        patch: c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(rotateRoute, async (c) => {
    const { workspaceId, extensionId } = c.req.valid("param");
    return c.json(
      await rotateExtensionSecret({
        workspaceId,
        extensionId,
        userId: c.get("userId"),
      }),
      200,
    );
  })
  .openapi(deleteRoute, async (c) => {
    const { workspaceId, extensionId } = c.req.valid("param");
    return c.json(
      await deleteExtension({
        workspaceId,
        extensionId,
        userId: c.get("userId"),
      }),
      200,
    );
  })
  .openapi(launchRoute, async (c) => {
    const { workspaceId, extensionId } = c.req.valid("param");
    const placement = await launchablePlacement(
      workspaceId,
      extensionId,
      may(c),
    );
    const context = await launchContext(
      c,
      workspaceId,
      placement,
      c.req.valid("json"),
    );
    return c.json(
      await launchExtension({
        workspaceId,
        extensionId,
        userId: c.get("userId"),
        ...context,
        may: may(c),
      }),
      200,
    );
  });

export default workspaceExtensions;
