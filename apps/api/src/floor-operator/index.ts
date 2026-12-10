import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireFreshSession } from "../shared-device/access";
import { isInstanceAdmin } from "../utils/is-instance-admin";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { requireUserSession } from "../utils/require-user-session";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  createOperator,
  listOperators,
  removeOperator,
  resetOperatorPin,
  setOperatorActive,
  updateOperator,
} from "./operators";
import {
  floorOperatorListSchema,
  floorOperatorRemovedSchema,
  floorOperatorSchema,
  floorOperatorWithPinSchema,
} from "./response";
import {
  createOperatorBody,
  operatorParam,
  updateOperatorBody,
  workspaceIdParam,
} from "./schema";

// Floor operators (D5): workspace members with a name, a role and a PIN, and
// no email or sign-in of their own. They work only by unlocking the
// workspace's enrolled shared devices, inside the device ceiling
// (shared-device/scope.ts), and Better Auth refuses them every other session
// (guards.ts). Here: the admin's list and the create, edit, PIN reset,
// deactivate, reactivate and remove actions.

const TAGS = ["Floor operators"];
const NOTE =
  " Needs a signed-in session; API keys, MCP or A2A connections and shared devices are refused.";
const FRESH_NOTE =
  " Makes a credential, so the session must have signed in within the last hour (403 otherwise).";

const forbidden = (action: string) =>
  errorResponse(
    `An API key, connection or shared device instead of a user session, or missing member:${action}`,
  );
const notFound = errorResponse(
  "Unknown operator, a removed one, or one of another workspace",
);

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

const allow = (action: "create" | "update" | "delete") =>
  [
    requireUserSession,
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ member: [action] }),
  ] as const;

// Each PIN made runs the password hasher: bounded per admin.
const pinMintLimit = createRateLimiter({
  name: "floor-operator-pin",
  windowSeconds: 60,
  max: 20,
});
const pinLimited = async (
  c: { get: (key: "userId") => string },
  next: () => Promise<void>,
) => {
  await enforceRateLimits([[pinMintLimit, c.get("userId")]]);
  return next();
};

const listRoute = createRoute({
  method: "get",
  operationId: "listFloorOperators",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "List a workspace's floor operators",
  description: `The workspace's floor operators by name, with their role, whether they can unlock devices, and whether they have a PIN and a badge. PINs and badge codes are never returned.${NOTE} Needs member:update.`,
  middleware: [...allow("update")] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The operators", floorOperatorListSchema),
    403: forbidden("update"),
  },
});

const createOperatorRoute = createRoute({
  method: "post",
  operationId: "createFloorOperator",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "Add a floor operator",
  description: `Adds a member with no email who can only unlock the workspace's shared devices, and returns their PIN once. They can't sign in anywhere else, be invited, or hold an API key, connection, owner or admin role.${NOTE} Needs member:create.${FRESH_NOTE}`,
  middleware: [...allow("create"), requireFreshSession, pinLimited] as const,
  request: { params: workspaceIdParam, body: jsonBody(createOperatorBody) },
  responses: {
    200: jsonResponse(
      "The operator and their PIN, shown once",
      floorOperatorWithPinSchema,
    ),
    400: errorResponse("Invalid name, role or badge code"),
    403: errorResponse(
      "Not a fresh user session, missing member:create, or a role above your own",
    ),
    409: errorResponse(
      "The name or badge is taken in the workspace (code OPERATOR_NAME_TAKEN or OPERATOR_BADGE_TAKEN), or the workspace has too many operators",
    ),
    429: errorResponse("Too many PINs made; see Retry-After"),
  },
});

const updateOperatorRoute = createRoute({
  method: "patch",
  operationId: "updateFloorOperator",
  path: "/workspace/{workspaceId}/{userId}",
  tags: TAGS,
  summary: "Rename an operator, change their role or badge",
  description: `Changes an operator's name, role (never owner or admin, within your own) or badge code (null forgets it).${NOTE} Needs member:update.`,
  middleware: [...allow("update")] as const,
  request: { params: operatorParam, body: jsonBody(updateOperatorBody) },
  responses: {
    200: jsonResponse("The operator", floorOperatorSchema),
    400: errorResponse("Invalid name, role or badge code"),
    403: errorResponse("Missing member:update, or a role above your own"),
    404: notFound,
    409: errorResponse(
      "The name or badge is taken in the workspace (code OPERATOR_NAME_TAKEN or OPERATOR_BADGE_TAKEN)",
    ),
  },
});

const resetPinRoute = createRoute({
  method: "post",
  operationId: "resetFloorOperatorPin",
  path: "/workspace/{workspaceId}/{userId}/reset-pin",
  tags: TAGS,
  summary: "Give an operator a new PIN",
  description: `Replaces the operator's PIN and returns the new one once. Every device they are unlocked on locks, and their wrong-PIN counts start afresh.${NOTE} Needs member:update.${FRESH_NOTE}`,
  middleware: [...allow("update"), requireFreshSession, pinLimited] as const,
  request: { params: operatorParam },
  responses: {
    200: jsonResponse(
      "The operator and their new PIN, shown once",
      floorOperatorWithPinSchema,
    ),
    403: errorResponse("Not a fresh user session, or missing member:update"),
    404: notFound,
    429: errorResponse("Too many PINs made; see Retry-After"),
  },
});

const deactivateRoute = createRoute({
  method: "post",
  operationId: "deactivateFloorOperator",
  path: "/workspace/{workspaceId}/{userId}/deactivate",
  tags: TAGS,
  summary: "Deactivate an operator",
  description: `The operator leaves every lock screen and every device they are unlocked on locks. Their membership, PIN and history stay; reactivate to undo.${NOTE} Needs member:update.`,
  middleware: [...allow("update")] as const,
  request: { params: operatorParam },
  responses: {
    200: jsonResponse("The operator", floorOperatorSchema),
    403: forbidden("update"),
    404: notFound,
  },
});

const reactivateRoute = createRoute({
  method: "post",
  operationId: "reactivateFloorOperator",
  path: "/workspace/{workspaceId}/{userId}/reactivate",
  tags: TAGS,
  summary: "Reactivate an operator",
  description: `The operator can unlock the workspace's shared devices with their PIN again.${NOTE} Needs member:update.`,
  middleware: [...allow("update")] as const,
  request: { params: operatorParam },
  responses: {
    200: jsonResponse("The operator", floorOperatorSchema),
    403: forbidden("update"),
    404: notFound,
  },
});

const removeRoute = createRoute({
  method: "delete",
  operationId: "removeFloorOperator",
  path: "/workspace/{workspaceId}/{userId}",
  tags: TAGS,
  summary: "Remove an operator",
  description: `Takes the operator out of the workspace for good: their membership and PIN go and every device they are unlocked on locks. Their tasks, comments and time keep their name.${NOTE} Needs member:delete.`,
  middleware: [...allow("delete")] as const,
  request: { params: operatorParam },
  responses: {
    200: jsonResponse("The removed operator's id", floorOperatorRemovedSchema),
    403: forbidden("delete"),
    404: notFound,
  },
});

const floorOperator = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listRoute, async (c) =>
    c.json(await listOperators(c.get("workspaceId")), 200),
  )
  .openapi(createOperatorRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await createOperator({
        workspaceId: c.get("workspaceId"),
        actorId: c.get("userId"),
        instanceAdmin: await isInstanceAdmin(c),
        operator: c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(resetPinRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await resetOperatorPin({
        workspaceId: c.get("workspaceId"),
        userId: c.req.valid("param").userId,
        actorId: c.get("userId"),
        instanceAdmin: await isInstanceAdmin(c),
      }),
      200,
    );
  })
  .openapi(deactivateRoute, async (c) =>
    c.json(
      await setOperatorActive({
        workspaceId: c.get("workspaceId"),
        userId: c.req.valid("param").userId,
        actorId: c.get("userId"),
        instanceAdmin: await isInstanceAdmin(c),
        active: false,
      }),
      200,
    ),
  )
  .openapi(reactivateRoute, async (c) =>
    c.json(
      await setOperatorActive({
        workspaceId: c.get("workspaceId"),
        userId: c.req.valid("param").userId,
        actorId: c.get("userId"),
        instanceAdmin: await isInstanceAdmin(c),
        active: true,
      }),
      200,
    ),
  )
  .openapi(updateOperatorRoute, async (c) =>
    c.json(
      await updateOperator({
        workspaceId: c.get("workspaceId"),
        userId: c.req.valid("param").userId,
        actorId: c.get("userId"),
        instanceAdmin: await isInstanceAdmin(c),
        patch: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(removeRoute, async (c) =>
    c.json(
      await removeOperator({
        workspaceId: c.get("workspaceId"),
        userId: c.req.valid("param").userId,
        actorId: c.get("userId"),
        instanceAdmin: await isInstanceAdmin(c),
      }),
      200,
    ),
  );

export default floorOperator;
