import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  appSwitchRefusalSchema,
  workspaceAppListSchema,
  workspaceAppSettingsSchema,
} from "./response";
import {
  setWorkspaceAppBody,
  updateAppSettingsBody,
  workspaceAppParam,
  workspaceIdParam,
} from "./schema";
import {
  getAppSettings,
  listWorkspaceApps,
  setWorkspaceApp,
  updateAppSettings,
} from "./service";
import "./subscribers";

// Customize sidebar → Modules: the per-workspace switch for each optional app. Reads are
// open to every member (navigation needs them); switching and app settings
// need workspace:manage_settings.

export {
  APP_DISABLED_CODE,
  appDisabledError,
  assertWorkspaceAppEnabled,
  enabledWorkspaceApps,
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
  workspaceAppEnabledCondition,
} from "./gate";
export {
  registerAppDisableGuard,
  registerAppEnableHook,
  registerAppSettings,
} from "./registry";

const TAGS = ["Apps"];

type Variables = BaseVariables & { workspaceId: string };

const listRoute = createRoute({
  method: "get",
  operationId: "listWorkspaceApps",
  path: "/workspace/{workspaceId}/apps",
  tags: TAGS,
  summary: "List workspace apps",
  description:
    "Every app this version offers, with whether it is on for the workspace, what it requires and when it was last switched on or off, plus the keys of the apps that are on. Any member can read it.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The workspace's apps", workspaceAppListSchema),
    403: errorResponse("No access to the workspace"),
  },
});

const setRoute = createRoute({
  method: "put",
  operationId: "setWorkspaceApp",
  path: "/workspace/{workspaceId}/apps/{appKey}",
  tags: TAGS,
  summary: "Switch an app on or off",
  description:
    "Switching on is refused while an app it requires is off; switching off is refused while an app that requires it is on, or while the app itself says it can't be turned off. Off hides the app and its routes answer 403 with code APP_DISABLED; its records, numbers and links are kept, and switching it back on restores them. Switching to the current state changes nothing. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: workspaceAppParam,
    body: {
      required: true,
      content: { "application/json": { schema: setWorkspaceAppBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "The workspace's apps after the switch",
      workspaceAppListSchema,
    ),
    400: errorResponse("Invalid body, or an app this version doesn't ship"),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
    409: jsonResponse(
      "Refused: switch other apps on or off first, or the app is in use",
      appSwitchRefusalSchema,
    ),
  },
});

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getWorkspaceAppSettings",
  path: "/workspace/{workspaceId}/apps/{appKey}/settings",
  tags: TAGS,
  summary: "Get an app's settings",
  description:
    "The app's workspace-level options, with defaults for anything never set. Any member can read them; they never hold secrets.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: workspaceAppParam },
  responses: {
    200: jsonResponse("The app's settings", workspaceAppSettingsSchema),
    403: errorResponse("No access to the workspace"),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateWorkspaceAppSettings",
  path: "/workspace/{workspaceId}/apps/{appKey}/settings",
  tags: TAGS,
  summary: "Update an app's settings",
  description:
    "Merges the given fields into the app's settings and checks them against the app's own rules. Works while the app is off, so it can be set up before it is switched on. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: workspaceAppParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateAppSettingsBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "The app's settings after the change",
      workspaceAppSettingsSchema,
    ),
    400: errorResponse("Invalid settings, or an app with no settings"),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const workspaceApps = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await listWorkspaceApps(workspaceId), 200);
  })
  .openapi(setRoute, async (c) => {
    const { workspaceId, appKey } = c.req.valid("param");
    const { enabled } = c.req.valid("json");
    const result = await setWorkspaceApp({
      workspaceId,
      appKey,
      enabled,
      userId: c.get("userId"),
    });
    return c.json(result, 200);
  })
  .openapi(getSettingsRoute, async (c) => {
    const { workspaceId, appKey } = c.req.valid("param");
    return c.json(await getAppSettings(workspaceId, appKey), 200);
  })
  .openapi(updateSettingsRoute, async (c) => {
    const { workspaceId, appKey } = c.req.valid("param");
    const { settings } = c.req.valid("json");
    const result = await updateAppSettings({
      workspaceId,
      appKey,
      patch: settings,
      userId: c.get("userId"),
    });
    return c.json(result, 200);
  });

export default workspaceApps;
