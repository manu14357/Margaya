import { type AppKey, getAppDefinition } from "@margaya/apps";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import implementation from "../implementation";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestLocale } from "../project-template/create";
import { probeProjectPermission } from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { appDisabledError, isWorkspaceAppEnabled } from "../workspace-app/gate";
import workspaceExtensions from "../workspace-extension";
import "./providers";
import { helpApp, moduleHelpProvider } from "./registry";
import {
  moduleSetupSchema,
  removedSampleDataSchema,
  removedSamplePlantSchema,
  samplePlantSchema,
} from "./response";
import {
  liveProductionProject,
  loadSamplePlant,
  plantLoadRights,
  plantParts,
  plantRemoveRights,
  removeSamplePlant,
  samplePlantState,
} from "./sample-plant";
import {
  helpParam,
  loadSampleDataBody,
  loadSamplePlantBody,
  moduleParam,
  workspaceParam,
} from "./schema";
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
    "The module's first steps (each done once the workspace has the thing, such as a work center or an item) and whether its sample data is loaded. Needs the module on and its read permission (for example maintenance:read). A page under an app, such as configurator under items, follows that app's switch and read permission.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: helpParam },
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

// The sample plant: one small factory across the modules that are on (see
// sample-plant.ts). Admins only, like module sample data.

const PLANT_ERRORS = {
  403: errorResponse(
    "No workspace access, a missing permission, or Items is off (code APP_DISABLED)",
  ),
} as const;

const plantStateRoute = createRoute({
  method: "get",
  operationId: "getSamplePlant",
  path: "/{workspaceId}/sample-plant",
  tags: TAGS,
  summary: "Get the sample plant's state",
  description:
    "Whether the sample plant is loaded, how many of its records are still tracked, and the sample work order and finished product while they exist. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The sample plant's state", samplePlantSchema),
    ...PLANT_ERRORS,
  },
});

const plantLoadRoute = createRoute({
  method: "post",
  operationId: "loadSamplePlant",
  path: "/{workspaceId}/sample-plant",
  tags: TAGS,
  summary: "Load the sample plant",
  description:
    "Creates one clearly named small factory through each module's own rules and remembers every record so it can be removed. Items must be on: a finished product made from three bought parts, its BOM and two-step routing on two work centers, and a site when the workspace has none. Only where the app is on: a stock location with opening stock of the parts (Inventory), a customer (Sales or Service), a supplier of the parts (Purchasing), a draft work order in the production project or a new sample project (Production), and a machine that sends signals on the first work center (Maintenance; its key is never shown). No prices, rates or costs are written. Needs workspace:manage_settings, item:create, item_method:update and release, work_center:manage, and for each part whose app is on: stock:read and adjust, customer:create, supplier:create and update, work_order:create and task:create (plus project:create when no usable production project is set), machine_signal:manage. A missing right refuses the whole load before anything is written. Refused while it is already loaded.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: workspaceParam,
    body: {
      required: false,
      content: { "application/json": { schema: loadSamplePlantBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "The sample plant's state after loading",
      samplePlantSchema,
    ),
    ...PLANT_ERRORS,
    409: errorResponse("The sample plant is already loaded"),
  },
});

const plantRemoveRoute = createRoute({
  method: "delete",
  operationId: "removeSamplePlant",
  path: "/{workspaceId}/sample-plant",
  tags: TAGS,
  summary: "Remove the sample plant",
  description:
    "Deletes what the sample plant load created, users of a record before the record: the machine, the draft work order (its task goes to the trash), a sample project (to the trash), the customer, the supplier, the opening stock with its movements, the stock location, the items with their method, the work centers and a sample site. A record people's own work uses now is kept and counted (a released work order, an item or work center on someone's order, stock that moved on, which is voided instead). Needs workspace:manage_settings and the rights to delete what is still tracked: machine_signal:manage, work_order:update and task:delete, project:delete, customer:delete, supplier:delete, stock:adjust, item:delete, work_center:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse(
      "What was removed and kept, and the state after",
      removedSamplePlantSchema,
    ),
    ...PLANT_ERRORS,
    404: errorResponse("No sample plant is loaded"),
  },
});

const moduleHelp = apiRouter<Variables>()
  .openapi(setupRoute, async (c) => {
    const { workspaceId, appKey } = c.req.valid("param");
    const app = helpApp(appKey);
    const read = getAppDefinition(app).readPermission;
    if (read) await assertMay(c, { [read.resource]: [read.action] });
    await assertModuleOn(workspaceId, app);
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
  })
  .openapi(plantStateRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await samplePlantState(workspaceId), 200);
  })
  .openapi(plantLoadRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    await assertModuleOn(workspaceId, "items");
    const parts = await plantParts(workspaceId);
    // The production project, when the caller may add orders to it.
    let projectId: string | null = null;
    if (parts.production) {
      const live = await liveProductionProject(workspaceId);
      if (
        live &&
        (await probeProjectPermission(c, live, {
          work_order: ["create"],
          task: ["create"],
        })) === "ok"
      ) {
        projectId = live;
      }
    }
    await assertMay(
      c,
      plantLoadRights(parts, {
        newProject: parts.production && !projectId,
      }),
    );
    const body = (c.req.valid("json") ?? {}) as { locale?: string };
    return c.json(
      await loadSamplePlant({
        workspaceId,
        userId: c.get("userId"),
        locale: await requestLocale(c, body.locale),
        parts,
        projectId,
      }),
      200,
    );
  })
  .openapi(plantRemoveRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const rights = await plantRemoveRights(workspaceId);
    if (Object.keys(rights).length > 0) await assertMay(c, rights);
    return c.json(
      await removeSamplePlant({ workspaceId, userId: c.get("userId") }),
      200,
    );
  })
  // The implementation hub and extensions, under /workspace too.
  .route("/", implementation)
  .route("/", workspaceExtensions);

export default moduleHelp;
