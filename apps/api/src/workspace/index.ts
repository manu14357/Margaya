import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { applyStarterRoute } from "../project-template";
import { requestLocale } from "../project-template/create";
import { applyStarter } from "../project-template/starters";
import { orSharedDevice } from "../shared-device/access";
import { requireUserSession } from "../utils/require-user-session";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  cancelWorkspaceDeletion,
  getWorkspaceDeletion,
  scheduleWorkspaceDeletion,
} from "../workspace-deletion/service";
import workspaceSecurity from "../workspace-security";
import getMyWorkspacePermissionsCtrl from "./controllers/get-my-workspace-permissions";
import getWorkspaceMemberCtrl from "./controllers/get-workspace-member";
import getWorkspaceMembersCtrl from "./controllers/get-workspace-members";
import {
  getWorkspaceSettings,
  updateWorkspaceSettings,
} from "./controllers/workspace-settings";
import {
  cancelWorkspaceDeletionRoute,
  getWorkspaceDeletionRoute,
  scheduleWorkspaceDeletionRoute,
} from "./deletion-routes";
import {
  getWorkspaceKind,
  previewKindSwitch,
  switchWorkspaceKind,
} from "./kind";
import {
  getWorkspaceKindRoute,
  previewWorkspaceKindRoute,
  switchWorkspaceKindRoute,
} from "./kind-routes";
import { canSeeMemberEmails } from "./member-emails";
import {
  workspaceMemberListSchema,
  workspaceMemberProfileSchema,
  workspacePermissionsSchema,
} from "./response";
import {
  workspaceIdParam,
  workspaceMemberParam,
  workspaceMembersQuery,
} from "./schema";
import {
  getWorkspaceSettingsRoute,
  updateWorkspaceSettingsRoute,
} from "./settings-routes";

const getWorkspaceMembersRoute = createRoute({
  method: "get",
  operationId: "getWorkspaceMembers",
  path: "/{workspaceId}/members",
  tags: ["Workspaces"],
  summary: "Get workspace members",
  description:
    "Get the members of a workspace, with their role. Without limit or cursor every member is returned, unordered. With them the list is one page, ordered by name then id: when a page holds limit members, pass the last one's id as cursor for the next. Other members' emails are left out when the workspace shows them to admins only (memberEmailVisibility) and the caller lacks member:update; your own is always present.",
  middleware: [workspaceAccess.fromParam("workspaceId")] as const,
  request: { params: workspaceIdParam, query: workspaceMembersQuery },
  responses: {
    200: jsonResponse("List of workspace members", workspaceMemberListSchema),
    400: errorResponse(
      "Workspace ID could not be determined, an invalid limit, or a cursor that is not a member of the workspace",
    ),
    403: errorResponse("No access to the workspace"),
  },
});

const getWorkspaceMemberRoute = createRoute({
  method: "get",
  operationId: "getWorkspaceMember",
  path: "/{workspaceId}/members/{userId}",
  tags: ["Workspaces"],
  summary: "Get a workspace member",
  description:
    "One member's profile header: name, email, avatar, role and when they joined. Only members of the workspace may read it, and only for current members. The email follows the members list: left out when the workspace shows emails to admins only and the caller lacks member:update, unless it is the caller's own.",
  middleware: [workspaceAccess.fromParam("workspaceId")] as const,
  request: { params: workspaceMemberParam },
  responses: {
    200: jsonResponse("The member", workspaceMemberProfileSchema),
    400: errorResponse("Workspace ID could not be determined"),
    403: errorResponse("No access to the workspace"),
    404: errorResponse("Not a member of this workspace"),
  },
});

const getMyWorkspacePermissionsRoute = createRoute({
  method: "get",
  operationId: "getMyWorkspacePermissions",
  path: "/{workspaceId}/permissions",
  tags: ["Workspaces"],
  summary: "Get my workspace permissions",
  description:
    "Your role in the workspace and every permission you hold there, in one response, resolved by the same rules the API uses to authorize each request (custom roles included). Clients use it to show only the actions the API will accept; the API still checks every request. Needs a signed-in session (API keys are refused) and membership of the workspace.",
  middleware: [
    // A person unlocked on a shared device reads theirs there, within the
    // device's ceiling (shared-device/scope.ts).
    orSharedDevice(requireUserSession),
    workspaceAccess.fromParam("workspaceId"),
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse(
      "Your role and permissions in the workspace",
      workspacePermissionsSchema,
    ),
    401: errorResponse("Not signed in"),
    403: errorResponse(
      "Not a member of the workspace, or the request used an API key",
    ),
  },
});

const workspace = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(getWorkspaceKindRoute, async (c) =>
    c.json({ kind: await getWorkspaceKind(c.get("workspaceId")) }, 200),
  )
  .openapi(previewWorkspaceKindRoute, async (c) =>
    c.json(
      await previewKindSwitch({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        to: c.req.valid("query").kind,
      }),
      200,
    ),
  )
  .openapi(switchWorkspaceKindRoute, async (c) =>
    c.json(
      await switchWorkspaceKind({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        to: c.req.valid("json").kind,
      }),
      200,
    ),
  )
  .openapi(getWorkspaceSettingsRoute, async (c) =>
    c.json(await getWorkspaceSettings(c.get("workspaceId")), 200),
  )
  .openapi(updateWorkspaceSettingsRoute, async (c) =>
    c.json(
      await updateWorkspaceSettings({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(getWorkspaceDeletionRoute, async (c) =>
    c.json(await getWorkspaceDeletion(c.get("workspaceId")), 200),
  )
  .openapi(scheduleWorkspaceDeletionRoute, async (c) =>
    c.json(
      await scheduleWorkspaceDeletion({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(cancelWorkspaceDeletionRoute, async (c) =>
    c.json(
      await cancelWorkspaceDeletion({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(applyStarterRoute, async (c) => {
    const body = c.req.valid("json");
    const sampleData = body.sampleData ?? false;
    if (
      sampleData &&
      !(await hasWorkspacePermission(c, { task: ["create"] }))
    ) {
      throw new HTTPException(403, {
        message: "Example tasks need the task:create permission",
      });
    }
    if (
      body.timezone !== undefined &&
      !(await hasWorkspacePermission(c, { workspace: ["manage_settings"] }))
    ) {
      throw new HTTPException(403, {
        message: "Setting the time zone needs workspace:manage_settings",
      });
    }
    const projects = await applyStarter({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      starterId: body.starterId,
      locale: await requestLocale(c, body.locale),
      sampleData,
      canCreateLabels: await hasWorkspacePermission(c, { label: ["create"] }),
      canCreateTasks: await hasWorkspacePermission(c, { task: ["create"] }),
      timezone: body.timezone,
    });
    return c.json({ projects }, 200);
  })
  .openapi(getMyWorkspacePermissionsRoute, async (c) =>
    c.json(await getMyWorkspacePermissionsCtrl(c), 200),
  )
  .openapi(getWorkspaceMembersRoute, async (c) =>
    c.json(
      await getWorkspaceMembersCtrl(
        c.get("workspaceId"),
        { userId: c.get("userId"), seesEmails: await canSeeMemberEmails(c) },
        c.req.valid("query"),
      ),
      200,
    ),
  )
  .openapi(getWorkspaceMemberRoute, async (c) =>
    c.json(
      await getWorkspaceMemberCtrl(
        c.get("workspaceId"),
        c.req.valid("param").userId,
        { userId: c.get("userId"), seesEmails: await canSeeMemberEmails(c) },
      ),
      200,
    ),
  )
  // Idle lock, email domains and OAuth apps (workspace-security/).
  .route("/", workspaceSecurity);

export default workspace;
