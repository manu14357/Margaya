import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  lookupNotFound,
} from "../openapi";
import { perIpLimit } from "../public-board/gate";
import { createRateLimiter } from "../utils/rate-limit";
import { requireUserSession } from "../utils/require-user-session";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { wallboardAccess } from "./access";
import {
  deletedWallboardSchema,
  wallboardListSchema,
  wallboardSchema,
  wallboardScreenSchema,
  wallboardSlideContentSchema,
  wallboardTileSchema,
  wallboardWithLinkSchema,
} from "./response";
import {
  createWallboardBody,
  projectIdParam,
  slideParam,
  tileParam,
  tileValueBody,
  updateWallboardBody,
  wallboardIdParam,
  wallboardTokenParam,
} from "./schema";
import { getScreen, getScreenSlide, resolveScreen } from "./screen";
import {
  createWallboard,
  deleteWallboard,
  listWallboards,
  revokeWallboardLink,
  rotateWallboardLink,
  setTileValue,
  updateWallboard,
} from "./service";

// Wallboards: read-only rotating displays of one project for wall screens.
// Managing them is an admin-level project setting (wallboard:manage);
// minting a screen link needs a signed-in session, because the link is a
// credential. A script pushes manual tile values with wallboard:push.

const TAGS = ["Wallboards"];
const SESSION_NOTE = " Needs a signed-in session; API keys are refused.";
const NOT_FOUND =
  "Unknown wallboard, or one in a project in the trash or that the caller can't see";

const manage = requireWorkspacePermission({ wallboard: ["manage"] });
const forbidden = errorResponse(
  "Missing wallboard:manage (in a restricted project, capped by the project role), or no access to the workspace",
);

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

const listRoute = createRoute({
  method: "get",
  operationId: "listWallboards",
  path: "/project/{projectId}",
  tags: TAGS,
  summary: "List a project's wallboards",
  description:
    "The project's wallboards with their slides, tiles, the person whose rights the screen reads with, and the state of the screen link (never the token). Needs wallboard:manage.",
  middleware: [workspaceAccess.fromProjectId(), manage] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("The wallboards", wallboardListSchema),
    403: forbidden,
    404: lookupNotFound("project"),
  },
});

const createRouteDef = createRoute({
  method: "post",
  operationId: "createWallboard",
  path: "/project/{projectId}",
  tags: TAGS,
  summary: "Create a wallboard",
  description: `Creates a wallboard: a name, a rotation of slides (the project board or shared views of the project, each with a dwell time), and up to 8 number tiles (manual values, tasks in a column, overdue tasks, or tasks with a label). It needs at least one slide or tile, and a project holds at most 20. The screen reads with the creator's rights. The screen token is returned only in this response.${SESSION_NOTE} Needs wallboard:manage.`,
  middleware: [
    requireUserSession,
    workspaceAccess.fromProjectId(),
    manage,
  ] as const,
  request: { params: projectIdParam, body: jsonBody(createWallboardBody) },
  responses: {
    201: jsonResponse(
      "The wallboard and its screen link, shown once",
      wallboardWithLinkSchema,
    ),
    400: errorResponse(
      "Invalid body, a view that isn't a shared view of the project, a column of another project, nothing to show, or the project's limit reached",
    ),
    403: errorResponse(
      "An API key instead of a user session, or missing wallboard:manage",
    ),
    404: lookupNotFound("project"),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateWallboard",
  path: "/{id}",
  tags: TAGS,
  summary: "Update a wallboard",
  description:
    "Changes any of the name, theme, clock, slides and tiles (`tiles` is the full list in order: tiles with an id are kept, the rest added, missing ones removed). Saving makes the caller the person whose rights the screen reads with. The screen link stays the same. Needs wallboard:manage.",
  middleware: [wallboardAccess(), manage] as const,
  request: { params: wallboardIdParam, body: jsonBody(updateWallboardBody) },
  responses: {
    200: jsonResponse("The wallboard", wallboardSchema),
    400: errorResponse(
      "Invalid body, an unknown tile id, a view or column outside the project, or nothing left to show",
    ),
    403: forbidden,
    404: errorResponse(NOT_FOUND),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteWallboard",
  path: "/{id}",
  tags: TAGS,
  summary: "Delete a wallboard",
  description:
    "Deletes the wallboard and its tiles; its screen link answers 404 from now on. Needs wallboard:manage.",
  middleware: [wallboardAccess(), manage] as const,
  request: { params: wallboardIdParam },
  responses: {
    200: jsonResponse("The deleted wallboard's id", deletedWallboardSchema),
    403: forbidden,
    404: errorResponse(NOT_FOUND),
  },
});

const rotateLinkRoute = createRoute({
  method: "post",
  operationId: "rotateWallboardLink",
  path: "/{id}/link",
  tags: TAGS,
  summary: "Create or replace a wallboard's screen link",
  description: `Gives the wallboard a new screen link and turns the old one off at once (screens on it show "not available" until they get the new link). The caller becomes the person whose rights the screen reads with. The token is returned only in this response.${SESSION_NOTE} Needs wallboard:manage.`,
  middleware: [requireUserSession, wallboardAccess(), manage] as const,
  request: { params: wallboardIdParam },
  responses: {
    200: jsonResponse(
      "The wallboard and its new screen link, shown once",
      wallboardWithLinkSchema,
    ),
    403: errorResponse(
      "An API key instead of a user session, or missing wallboard:manage",
    ),
    404: errorResponse(NOT_FOUND),
  },
});

const revokeLinkRoute = createRoute({
  method: "delete",
  operationId: "revokeWallboardLink",
  path: "/{id}/link",
  tags: TAGS,
  summary: "Turn off a wallboard's screen link",
  description:
    "Turns the screen link off; every screen on it answers 404 at once. Create a new link to show the wallboard again. Needs wallboard:manage.",
  middleware: [wallboardAccess(), manage] as const,
  request: { params: wallboardIdParam },
  responses: {
    200: jsonResponse("The wallboard", wallboardSchema),
    403: forbidden,
    404: errorResponse(NOT_FOUND),
  },
});

const setTileValueRoute = createRoute({
  method: "put",
  operationId: "setWallboardTileValue",
  path: "/{id}/tiles/{tileId}/value",
  tags: TAGS,
  summary: "Set a number tile's value",
  description:
    'Sets the value of one of the wallboard\'s manual tiles, for example "Safety days: 128" from a plant or warehouse system. Use an API key whose scope includes the Wallboards area. Screens show it within about 30 seconds. Needs wallboard:push.',
  middleware: [
    wallboardAccess(),
    requireWorkspacePermission({ wallboard: ["push"] }),
  ] as const,
  request: { params: tileParam, body: jsonBody(tileValueBody) },
  responses: {
    200: jsonResponse("The tile", wallboardTileSchema),
    400: errorResponse("Invalid value"),
    403: errorResponse(
      "Missing wallboard:push, an API key without the Wallboards area, or no access to the workspace",
    ),
    404: errorResponse(`${NOT_FOUND}, or a tile that isn't on it`),
    409: errorResponse("Only manual tiles take a value"),
  },
});

type Variables = BaseVariables & { workspaceId: string; projectId: string };

const wallboard = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listWallboards(c.req.valid("param").projectId), 200),
  )
  .openapi(createRouteDef, async (c) =>
    c.json(
      await createWallboard(
        c.get("workspaceId"),
        c.req.valid("param").projectId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      201,
    ),
  )
  .openapi(updateRoute, async (c) =>
    c.json(
      await updateWallboard(
        c.req.valid("param").id,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(deleteRoute, async (c) =>
    c.json(
      await deleteWallboard(c.req.valid("param").id, c.get("userId")),
      200,
    ),
  )
  .openapi(rotateLinkRoute, async (c) =>
    c.json(
      await rotateWallboardLink(c.req.valid("param").id, c.get("userId")),
      200,
    ),
  )
  .openapi(revokeLinkRoute, async (c) =>
    c.json(
      await revokeWallboardLink(c.req.valid("param").id, c.get("userId")),
      200,
    ),
  )
  .openapi(setTileValueRoute, async (c) => {
    const { id, tileId } = c.req.valid("param");
    return c.json(
      await setTileValue(id, tileId, c.req.valid("json").value),
      200,
    );
  });

export default wallboard;

// --- The screen: no session, the token in the path is the only credential.

// A screen reloads its summary every 30 seconds and a slide each time it
// shows; this bounds token guessing and load from one address.
const screenReadLimit = createRateLimiter({
  name: "wallboard-screen-read",
  windowSeconds: 60,
  max: 300,
});

const SCREEN_404 =
  "Unknown or turned-off screen link, a deleted wallboard, a project in the trash or archived, or an owner who can no longer read the project";

const getScreenRoute = createRoute({
  method: "get",
  operationId: "getWallboardScreen",
  path: "/{token}",
  tags: TAGS,
  summary: "Get a wallboard screen",
  description:
    "What a wall screen shows: the wallboard's name, theme, clock setting, the slides that can be shown now and the tiles with their values and colours. The token in the path is the only credential and reaches nothing else. Every request re-checks the link and the rights of the person the screen reads as. Works without signing in.",
  security: [],
  middleware: [perIpLimit(screenReadLimit)] as const,
  request: { params: wallboardTokenParam },
  responses: {
    200: jsonResponse("The screen", wallboardScreenSchema),
    404: errorResponse(SCREEN_404),
    429: errorResponse("Too many requests; see Retry-After"),
  },
});

const getSlideRoute = createRoute({
  method: "get",
  operationId: "getWallboardScreenSlide",
  path: "/{token}/slides/{index}",
  tags: TAGS,
  summary: "Get a wallboard slide",
  description:
    "One slide's tasks, grouped as its view groups them (a board by column), at most 15 per group and 12 groups, with only the fields the view shows. A calendar slide lists the next 14 days. No task or person ids. Works without signing in.",
  security: [],
  middleware: [perIpLimit(screenReadLimit)] as const,
  request: { params: slideParam },
  responses: {
    200: jsonResponse("The slide", wallboardSlideContentSchema),
    400: errorResponse("Invalid slide index"),
    404: errorResponse(`${SCREEN_404}, or a slide that is no longer available`),
    429: errorResponse("Too many requests; see Retry-After"),
    503: errorResponse("The slide took too long to load"),
  },
});

const screenRouter = apiRouter();
screenRouter.use("*", async (c, next) => {
  await next();
  // The URL is a secret: keep it out of caches, indexes and referrers.
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex");
  c.header("Referrer-Policy", "no-referrer");
});

/** Mounted before the app-wide auth middleware: the token authenticates. */
export const wallboardScreen = screenRouter
  .openapi(getScreenRoute, async (c) =>
    c.json(
      await getScreen(await resolveScreen(c.req.valid("param").token)),
      200,
    ),
  )
  .openapi(getSlideRoute, async (c) => {
    const { token, index } = c.req.valid("param");
    return c.json(await getScreenSlide(await resolveScreen(token), index), 200);
  });
