import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  workspaceKindBody,
  workspaceKindPreviewSchema,
  workspaceKindQuery,
  workspaceKindResultSchema,
  workspaceKindStateSchema,
} from "./kind-schema";
import { workspaceIdParam } from "./schema";

// The workspace type (workspace/kind.ts). Reading it is open to members;
// previewing and switching need the same rights as the other workspace
// settings, because a switch turns apps on or off for everyone.

const TAGS = ["Workspaces"];
const manageSettings = requireWorkspacePermission({
  workspace: ["update", "manage_settings"],
});

export const getWorkspaceKindRoute = createRoute({
  method: "get",
  operationId: "getWorkspaceKind",
  path: "/{workspaceId}/kind",
  tags: TAGS,
  summary: "Get the workspace type",
  description:
    "Whether the workspace is for projects, manufacturing or both. Any member can read it.",
  middleware: [
    workspaceAccess.fromParam("workspaceId"),
    requireWorkspacePermission({ workspace: ["read"] }),
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The workspace type", workspaceKindStateSchema),
    403: errorResponse("No access to the workspace"),
    404: errorResponse("Workspace not found"),
  },
});

export const previewWorkspaceKindRoute = createRoute({
  method: "get",
  operationId: "previewWorkspaceKind",
  path: "/{workspaceId}/kind/preview",
  tags: TAGS,
  summary: "Preview a workspace type switch",
  description:
    "What switching to the given type would do, changing nothing: the apps it turns on, the apps it turns off (hidden, never deleted) and the apps it must leave on, with why. Going to projects turns the plant apps off; coming from projects turns the type's apps on; between manufacturing and both the apps stay. Needs workspace:update and workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam("workspaceId"),
    manageSettings,
  ] as const,
  request: { params: workspaceIdParam, query: workspaceKindQuery },
  responses: {
    200: jsonResponse("What the switch would do", workspaceKindPreviewSchema),
    400: errorResponse("Unknown type"),
    403: errorResponse(
      "No workspace access, or missing workspace:update or workspace:manage_settings",
    ),
    404: errorResponse("Workspace not found"),
  },
});

export const switchWorkspaceKindRoute = createRoute({
  method: "put",
  operationId: "switchWorkspaceKind",
  path: "/{workspaceId}/kind",
  tags: TAGS,
  summary: "Switch the workspace type",
  description:
    "Sets the type and turns apps on or off as the preview says, in one step, through each app's own setup and guards. Nothing is deleted: an app turned off keeps its records and gets them back when it is on again. Switching to the current type changes nothing. Every member's screens follow at once. Needs workspace:update and workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam("workspaceId"),
    manageSettings,
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: workspaceKindBody } },
    },
  },
  responses: {
    200: jsonResponse("What the switch did", workspaceKindResultSchema),
    400: errorResponse("Invalid body or unknown type"),
    403: errorResponse(
      "No workspace access, or missing workspace:update or workspace:manage_settings",
    ),
    404: errorResponse("Workspace not found"),
  },
});
