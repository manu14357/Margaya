import type { Context } from "hono";
import { readableRecordTypes } from "../app-record/access";
import { appRecordTypes } from "../app-record/registry";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { isWorkspaceGuest } from "../project/visibility";
import {
  projectsCappedAgainst,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import globalSearch from "./controllers/global-search";
import { searchResponseSchema } from "./response";
import { searchQuery } from "./schema";

const globalSearchRoute = createRoute({
  method: "get",
  operationId: "globalSearch",
  path: "/",
  tags: ["Search"],
  summary: "Global search",
  description:
    "Search across tasks, projects, workspaces, comments, activities, pages, whiteboards, cycles, modules, saved views, intake requests and app records in one workspace. Tasks, comments and activities need task:read, projects need project:read. Pages need page:read and appear only when public or the caller's own, not archived, in projects with Pages on. Whiteboards need whiteboard:read and match by title and the text on the board; archived boards, boards in the trash, projects with Whiteboards off and projects whose project role withholds whiteboard:read are left out. Cycles, modules and views need cycle:read, module:read and view:read; archived cycles and modules, other people's private views, and projects with the feature off are left out. Intake requests not yet accepted appear with intake:read, or only the caller's own with intake:create alone. Matching is PostgreSQL full-text search: `q` takes web-search syntax (\"quoted phrases\", `or`, `-exclude`), the last word also matches as a prefix, and accents are ignored where the server supports it. A whole-query task key such as `WEB-12` ranks first. Chinese, Japanese and Thai text also matches by substring. App records (quality issues, maintenance orders, ...) match by number and title, only for apps that are on and whose read permission the caller holds, and never for guests; their results carry `recordType` and `path`, and an exact number scores 10. Results are ranked by relevance and returned as a single flat list, each entry tagged with its `type`; task, comment, page and whiteboard results carry a highlighted `snippet`. An activity is never matched or described by what it says about a project the caller can't see.",
  middleware: [workspaceAccess.fromQuery()] as const,
  request: { query: searchQuery },
  responses: {
    200: jsonResponse("Ranked search results", searchResponseSchema),
    400: errorResponse(
      "Invalid query, or workspace ID could not be determined",
    ),
    403: errorResponse("No access to the workspace"),
  },
});

/** What the caller's role, and their API key, let them find. */
async function searchPermissions(c: Context) {
  const can = await workspacePermissionChecker(c);
  const intakeVisibility: "all" | "own" | "none" = can({ intake: ["read"] })
    ? "all"
    : can({ intake: ["create"] })
      ? "own"
      : "none";
  // Views can be workspace-wide, which is outside what a guest may reach.
  const guest = await isWorkspaceGuest(c.get("userId"), c.get("workspaceId"));
  const canReadWhiteboards = can({ whiteboard: ["read"] });
  return {
    canReadTasks: can({ task: ["read"] }),
    canReadProjects: can({ project: ["read"] }),
    canReadPages: can({ page: ["read"] }),
    canReadWhiteboards,
    // Projects whose project role withholds whiteboard:read, as the
    // workspace board list leaves them out.
    whiteboardCappedProjects: canReadWhiteboards
      ? await projectsCappedAgainst(c, { whiteboard: ["read"] })
      : [],
    canReadCycles: can({ cycle: ["read"] }),
    canReadModules: can({ module: ["read"] }),
    canReadViews: can({ view: ["read"] }) && !guest,
    intakeVisibility,
    // App records are workspace-level: never for guests (readableRecordTypes).
    recordTypes: await readableRecordTypes(
      c,
      c.get("workspaceId"),
      await enabledWorkspaceApps(c.get("workspaceId")),
      appRecordTypes(),
    ),
  };
}

const search = apiRouter().openapi(globalSearchRoute, async (c) => {
  const { q, type, workspaceId, projectId, limit, userEmail } =
    c.req.valid("query");

  return c.json(
    await globalSearch({
      query: q,
      userId: c.get("userId"),
      userEmail,
      type,
      workspaceId,
      projectId,
      limit,
      ...(await searchPermissions(c)),
    }),
    200,
  );
});

export default search;
