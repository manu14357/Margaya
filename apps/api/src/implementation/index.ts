import { getAppDefinition } from "@margaya/apps";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { implementationHubSchema } from "./response";
import { checkStepBody, hubStepParam, hubWorkspaceParam } from "./schema";
import { checkStep, implementationHub } from "./service";
import "./subscribers";

// The implementation hub (Settings → Get started). Chained onto the module
// help router, so mounted under /workspace. Every member may read it
// (modules show only when on and readable); ticking a hand-ticked step needs
// workspace:manage_settings.

const TAGS = ["Apps"];

const hubRoute = createRoute({
  method: "get",
  operationId: "getImplementationHub",
  path: "/{workspaceId}/implementation",
  tags: TAGS,
  summary: "Get the implementation hub",
  description:
    "The workspace's set-up checklist, shaped by its type: the workspace (company details for plants, people, roles), the work tools (projects workspaces and both), the plant (sites, apps) and each module that is on and that you may read (its own setup checklist), then training and go-live. Most steps tick themselves once the workspace has the thing; reviewRoles, trainPeople and goLive are ticked by hand. Needs workspace:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["read"] }),
  ] as const,
  request: { params: hubWorkspaceParam },
  responses: {
    200: jsonResponse("The checklist", implementationHubSchema),
    403: errorResponse("No workspace access, or missing workspace:read"),
  },
});

const checkRoute = createRoute({
  method: "put",
  operationId: "checkImplementationStep",
  path: "/{workspaceId}/implementation/steps/{stepKey}",
  tags: TAGS,
  summary: "Tick or untick a set-up step",
  description:
    "Ticks (done: true) or unticks a step that no data can prove: reviewRoles, trainPeople or goLive. Repeating changes nothing. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: hubStepParam,
    body: {
      required: true,
      content: { "application/json": { schema: checkStepBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "The checklist after the change",
      implementationHubSchema,
    ),
    400: errorResponse("Not a hand-ticked step"),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const implementation = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(hubRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await implementationHub(workspaceId, async (appKey) => {
        const read = getAppDefinition(appKey).readPermission;
        return read
          ? hasWorkspacePermission(c, { [read.resource]: [read.action] })
          : true;
      }),
      200,
    );
  })
  .openapi(checkRoute, async (c) => {
    const { workspaceId, stepKey } = c.req.valid("param");
    await checkStep({
      workspaceId,
      stepKey,
      userId: c.get("userId"),
      done: c.req.valid("json").done,
    });
    return c.json(
      await implementationHub(workspaceId, async (appKey) => {
        const read = getAppDefinition(appKey).readPermission;
        return read
          ? hasWorkspacePermission(c, { [read.resource]: [read.action] })
          : true;
      }),
      200,
    );
  });

export default implementation;
