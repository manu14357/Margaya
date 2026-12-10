import { type AppKey, getAppDefinition } from "@margaya/apps";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestLocale } from "../project-template/create";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { appDisabledError, isWorkspaceAppEnabled } from "../workspace-app/gate";
import "./providers";
import { moduleHelpProvider } from "./registry";
import { moduleSetupSchema, removedSampleDataSchema } from "./response";
import { loadSampleDataBody, moduleParam } from "./schema";
import { loadSampleData, moduleSetup, removeSampleData } from "./service";

// Module help (tag "Apps"): the setup checklist on a module's intro card,
// and its "Load sample data" / "Remove sample data". Mounted under
// /workspace. Every route needs the module on; reading the checklist needs
// the module's own read permission, and sample data is for admins
// (workspace:manage_settings, plus project:create and task:create because
// it makes a project and tasks, plus the module's own create rights; the
// removal needs project:delete and the module's delete rights).

const TAGS = ["Apps"];

type Variables = BaseVariables & { workspaceId: string };

const MODULE_ERRORS = {
  403: errorResponse(
    "No workspace access, a missing permission, or the module is off (code APP_DISABLED)",
  ),
} as const;

async function assertModuleOn(workspaceId: string, appKey: AppKey) {
  if (!(await isWorkspaceAppEnabled(workspaceId, appKey))) {
    throw appDisabledError(appKey);
  }
}

async function assertMay(c: Context, permissions: Record<string, string[]>) {
  if (!(await hasWorkspacePermission(c, permissions))) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
}

/** The module's rights plus the route's own, actions of one resource merged. */
function withRights(
  own: Record<string, string[]> | undefined,
  base: Record<string, string[]>,
): Record<string, string[]> {
  const merged: Record<string, string[]> = { ...base };
  for (const [resource, actions] of Object.entries(own ?? {})) {
    merged[resource] = [...new Set([...(merged[resource] ?? []), ...actions])];
  }
  return merged;
}

const setupRoute = createRoute({
  method: "get",
  operationId: "getModuleSetup",
  path: "/{workspaceId}/apps/{appKey}/setup",
  tags: TAGS,
  summary: "Get a module's setup checklist",
  description:
    "The module's first steps (each done once the workspace has the thing, such as a work center or an item) and whether its sample data is loaded. Needs the module on and its read permission (for example maintenance:read).",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: moduleParam },
  responses: {
    200: jsonResponse("The module's checklist", moduleSetupSchema),
    ...MODULE_ERRORS,
  },
});

const loadRoute = createRoute({
  method: "post",
  operationId: "loadModuleSampleData",
  path: "/{workspaceId}/apps/{appKey}/sample-data",
  tags: TAGS,
  summary: "Load a module's sample data",
  description:
    "Creates a small, clearly named set of example records for the module (for Maintenance: work centers, failure modes and an order in a new sample project), each through the module's own rules, and remembers them so they can be removed. Refused while the module is off or its sample data is already loaded. Needs workspace:manage_settings, project:create, task:create and the module's own rights for what it creates (Quality: quality_issue:create, asset:create and gauge:update; Maintenance: maintenance:create and delete, work_center:manage; Costing: cost:read and project:update).",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: moduleParam,
    body: {
      required: false,
      content: { "application/json": { schema: loadSampleDataBody } },
    },
  },
  responses: {
    200: jsonResponse("The checklist after loading", moduleSetupSchema),
    ...MODULE_ERRORS,
    404: errorResponse("The module has no sample data"),
    409: errorResponse("The sample data is already loaded"),
  },
});

const removeRoute = createRoute({
  method: "delete",
  operationId: "removeModuleSampleData",
  path: "/{workspaceId}/apps/{appKey}/sample-data",
  tags: TAGS,
  summary: "Remove a module's sample data",
  description:
    "Deletes the records the sample load created, newest first: sample projects go to the trash (restore them there to undo), other records are deleted. A sample record that people's own work uses now is kept and counted. Needs the module on, workspace:manage_settings, project:delete and the module's rights to delete what it made (Quality: asset:delete; Maintenance: maintenance:delete, work_center:manage).",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: moduleParam },
  responses: {
    200: jsonResponse(
      "What was removed and kept, and the checklist after",
      removedSampleDataSchema,
    ),
    ...MODULE_ERRORS,
    404: errorResponse("No sample data is loaded"),
  },
});

const moduleHelp = apiRouter<Variables>()
  .openapi(setupRoute, async (c) => {
    const { workspaceId, appKey } = c.req.valid("param");
    const read = getAppDefinition(appKey).readPermission;
    if (read) await assertMay(c, { [read.resource]: [read.action] });
    await assertModuleOn(workspaceId, appKey);
    return c.json(await moduleSetup(workspaceId, appKey), 200);
  })
  .openapi(loadRoute, async (c) => {
    const { workspaceId, appKey } = c.req.valid("param");
    await assertMay(
      c,
      withRights(moduleHelpProvider(appKey)?.sample?.loadPermissions, {
        project: ["create"],
        task: ["create"],
      }),
    );
    await assertModuleOn(workspaceId, appKey);
    const body = (c.req.valid("json") ?? {}) as { locale?: string };
    return c.json(
      await loadSampleData({
        workspaceId,
        appKey,
        userId: c.get("userId"),
        locale: await requestLocale(c, body.locale),
      }),
      200,
    );
  })
  .openapi(removeRoute, async (c) => {
    const { workspaceId, appKey } = c.req.valid("param");
    await assertMay(
      c,
      withRights(moduleHelpProvider(appKey)?.sample?.removePermissions, {
        project: ["delete"],
      }),
    );
    await assertModuleOn(workspaceId, appKey);
    return c.json(
      await removeSampleData({ workspaceId, appKey, userId: c.get("userId") }),
      200,
    );
  });

export default moduleHelp;
