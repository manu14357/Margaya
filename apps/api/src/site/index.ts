import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { deletedSiteSchema, siteListSchema, siteSchema } from "./response";
import {
  createSiteBody,
  listSitesQuery,
  siteIdParam,
  updateSiteBody,
  workspaceIdParam,
} from "./schema";
import {
  createSite,
  deleteSite,
  listSites,
  loadSite,
  SITE_NOT_FOUND,
  type SiteRow,
  updateSite,
} from "./service";
import "./subscribers";

// Sites (tag "Sites"): plants, warehouses and offices of a workspace. Part
// of the platform frame, so they work with every app off. Any member reads
// them; writes need workspace:manage_settings.

const TAGS = ["Sites"];

type Variables = BaseVariables & { workspaceId: string; site: SiteRow };

/**
 * Resolves `/site/{siteId}` to its workspace, checks the caller may use
 * that workspace (an unknown site and one of another workspace both answer
 * 404) and keeps the row for the handler. Reads the raw path param.
 */
function siteAccess() {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const site = await loadSite(c.req.param("siteId") ?? "");
    if (!site) throw new HTTPException(404, { message: SITE_NOT_FOUND });
    try {
      await validateWorkspaceAccess(
        userId,
        site.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: SITE_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", site.workspaceId);
    c.set("site", site);
    return next();
  };
}

const manageSettings = requireWorkspacePermission({
  workspace: ["manage_settings"],
});

const listRoute = createRoute({
  method: "get",
  operationId: "listSites",
  path: "/workspace/{workspaceId}/sites",
  tags: TAGS,
  summary: "List sites",
  description:
    "The workspace's sites by name; archived sites only when asked. Any member can read them.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: workspaceIdParam, query: listSitesQuery },
  responses: {
    200: jsonResponse("The sites", siteListSchema),
    403: errorResponse("No access to the workspace"),
  },
});

const createRouteDef = createRoute({
  method: "post",
  operationId: "createSite",
  path: "/workspace/{workspaceId}/sites",
  tags: TAGS,
  summary: "Add a site",
  description:
    "Adds a site with a code that is unique in the workspace (ignoring case), a name, an optional time zone and an optional top-level register location it stands for. Needs workspace:manage_settings.",
  middleware: [workspaceAccess.fromParam(), manageSettings] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createSiteBody } },
    },
  },
  responses: {
    200: jsonResponse("The new site", siteSchema),
    400: errorResponse(
      "Invalid body, unknown time zone, or a location that is not a top-level location of this workspace",
    ),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
    409: errorResponse(
      "The code is taken, or another site already stands for the location",
    ),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateSite",
  path: "/site/{siteId}",
  tags: TAGS,
  summary: "Change, archive or restore a site",
  description:
    "Changes the code, name, time zone or register location, or archives (archived: true) or restores (archived: false) the site. Archived sites leave pickers; records keep them. Needs workspace:manage_settings.",
  middleware: [siteAccess(), manageSettings] as const,
  request: {
    params: siteIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateSiteBody } },
    },
  },
  responses: {
    200: jsonResponse("The site after the change", siteSchema),
    400: errorResponse("Invalid body, unknown time zone or invalid location"),
    403: errorResponse("Missing workspace:manage_settings"),
    404: errorResponse(
      "Unknown site, or one in a workspace the caller can't reach",
    ),
    409: errorResponse(
      "The code is taken, or another site already stands for the location",
    ),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteSite",
  path: "/site/{siteId}",
  tags: TAGS,
  summary: "Delete a site",
  description:
    "Deletes a site no record uses. A site that records use is refused with 409; archive it instead. Needs workspace:manage_settings.",
  middleware: [siteAccess(), manageSettings] as const,
  request: { params: siteIdParam },
  responses: {
    200: jsonResponse("The site was deleted", deletedSiteSchema),
    403: errorResponse("Missing workspace:manage_settings"),
    404: errorResponse(
      "Unknown site, or one in a workspace the caller can't reach",
    ),
    409: errorResponse("Records use the site; archive it instead"),
  },
});

const sites = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { includeArchived } = c.req.valid("query");
    return c.json(
      await listSites(workspaceId, {
        includeArchived: includeArchived === "true",
      }),
      200,
    );
  })
  .openapi(createRouteDef, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    const site = await createSite({
      workspaceId,
      userId: c.get("userId"),
      ...body,
    });
    return c.json(site, 200);
  })
  .openapi(updateRoute, async (c) => {
    const site = await updateSite(
      c.get("site"),
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(site, 200);
  })
  .openapi(deleteRoute, async (c) => {
    return c.json(await deleteSite(c.get("site"), c.get("userId")), 200);
  });

export default sites;
