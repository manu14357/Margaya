import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requirePeopleApp } from "../people/platform";
import { workspaceParam } from "../people/schema";
import { requestHiddenProjectIds } from "../project/visibility";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  suggestionCreatedSchema,
  suggestionListSchema,
  suggestionOkSchema,
  suggestionSchema,
} from "./response";
import {
  answerSuggestionBody,
  convertSuggestionBody,
  createSuggestionBody,
  listSuggestionsQuery,
  suggestionParam,
} from "./schema";
import {
  answerSuggestion,
  convertSuggestion,
  createSuggestion,
  getSuggestion,
  listSuggestions,
  setSuggestionStatus,
  withdrawSuggestion,
} from "./service";
import { SUGGESTION_NOT_FOUND } from "./types";

// The suggestion box, mounted on the People router (/people). Sending needs
// suggestion:create, seeing one's own ideas suggestion:read, reviewing
// suggestion:manage. These routes are deliberately not in the audit log's
// request rules: an entry would name the author of an anonymous idea.

const TAGS = ["Suggestions"];
type Variables = BaseVariables & { workspaceId: string };

const CREATE = { suggestion: ["create"] };
const READ = { suggestion: ["read"] };
const MANAGE = { suggestion: ["manage"] };
const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePeopleApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the People app is off in this workspace`,
  );
const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});
const reviews = (c: Context) => hasWorkspacePermission(c, MANAGE);

async function one(c: Context, suggestionId: string) {
  return getSuggestion(
    callerOf(c),
    suggestionId,
    await reviews(c),
    await requestHiddenProjectIds(c),
  );
}

const listRoute = createRoute({
  method: "get",
  operationId: "listSuggestions",
  path: "/{workspaceId}/suggestions",
  tags: TAGS,
  summary: "List ideas from the suggestion box",
  description:
    "Newest first. scope=mine: the caller's own ideas with their answers (suggestion:read); scope=all: every idea (suggestion:manage). The author of an anonymous idea is never shown to anybody else.",
  middleware: access(READ),
  request: { params: workspaceParam, query: listSuggestionsQuery },
  responses: {
    200: jsonResponse("The ideas", suggestionListSchema),
    403: denied("suggestion:read, or suggestion:manage for scope=all"),
  },
});

const createRouteDef = createRoute({
  method: "post",
  operationId: "createSuggestion",
  path: "/{workspaceId}/suggestions",
  tags: TAGS,
  summary: "Send an idea",
  description:
    "With anonymous true, reviewers never learn who sent it. At most 50 open ideas per person. Needs suggestion:create.",
  middleware: access(CREATE),
  request: { params: workspaceParam, body: json(createSuggestionBody) },
  responses: {
    201: jsonResponse("The new idea", suggestionCreatedSchema),
    400: errorResponse("An invalid field"),
    403: denied("suggestion:create"),
    429: errorResponse("Too many open ideas"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getSuggestion",
  path: "/{workspaceId}/suggestions/{suggestionId}",
  tags: TAGS,
  summary: "Get an idea",
  description:
    "The caller's own idea (suggestion:read), or any idea for suggestion:manage. Somebody else's idea answers 404.",
  middleware: access(READ),
  request: { params: suggestionParam },
  responses: {
    200: jsonResponse("The idea", suggestionSchema),
    403: denied("suggestion:read"),
    404: errorResponse(SUGGESTION_NOT_FOUND),
  },
});

const withdrawRoute = createRoute({
  method: "delete",
  operationId: "withdrawSuggestion",
  path: "/{workspaceId}/suggestions/{suggestionId}",
  tags: TAGS,
  summary: "Withdraw an idea",
  description:
    "The author's own idea, while no reviewer has handled it. Needs suggestion:create.",
  middleware: access(CREATE),
  request: { params: suggestionParam },
  responses: {
    200: jsonResponse("Withdrawn", suggestionOkSchema),
    403: denied("suggestion:create"),
    404: errorResponse(SUGGESTION_NOT_FOUND),
    409: errorResponse("A reviewer has handled it"),
  },
});

const answerRoute = createRoute({
  method: "post",
  operationId: "answerSuggestion",
  path: "/{workspaceId}/suggestions/{suggestionId}/answer",
  tags: TAGS,
  summary: "Answer an idea",
  description:
    "Writes (or rewrites) the answer the author sees, and closes the idea with close true. The author is told. Needs suggestion:manage.",
  middleware: access(MANAGE),
  request: { params: suggestionParam, body: json(answerSuggestionBody) },
  responses: {
    200: jsonResponse("The idea", suggestionSchema),
    400: errorResponse("An invalid field"),
    403: denied("suggestion:manage"),
    404: errorResponse(SUGGESTION_NOT_FOUND),
  },
});

const closeRoute = createRoute({
  method: "post",
  operationId: "closeSuggestion",
  path: "/{workspaceId}/suggestions/{suggestionId}/close",
  tags: TAGS,
  summary: "Close an idea",
  description:
    "Closing a closed idea changes nothing. Needs suggestion:manage.",
  middleware: access(MANAGE),
  request: { params: suggestionParam },
  responses: {
    200: jsonResponse("The idea", suggestionSchema),
    403: denied("suggestion:manage"),
    404: errorResponse(SUGGESTION_NOT_FOUND),
  },
});

const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenSuggestion",
  path: "/{workspaceId}/suggestions/{suggestionId}/reopen",
  tags: TAGS,
  summary: "Reopen an idea",
  description:
    "Opens a closed idea again; a task it became stays. Needs suggestion:manage.",
  middleware: access(MANAGE),
  request: { params: suggestionParam },
  responses: {
    200: jsonResponse("The idea", suggestionSchema),
    403: denied("suggestion:manage"),
    404: errorResponse(SUGGESTION_NOT_FOUND),
  },
});

const convertRoute = createRoute({
  method: "post",
  operationId: "convertSuggestion",
  path: "/{workspaceId}/suggestions/{suggestionId}/task",
  tags: TAGS,
  summary: "Turn an idea into a task",
  description:
    "Creates a task in the project (the reviewer is its creator; it names nobody else), links it and closes the idea. Needs suggestion:manage and task:create in the project; a project the caller can't see answers 404.",
  middleware: access(MANAGE),
  request: { params: suggestionParam, body: json(convertSuggestionBody) },
  responses: {
    200: jsonResponse("The idea", suggestionSchema),
    400: errorResponse("An invalid field"),
    403: denied("suggestion:manage, or task:create in the project"),
    404: errorResponse("The idea or the project was not found"),
    409: errorResponse("The idea is a task already"),
  },
});

const router = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const query = c.req.valid("query");
    if (query.scope === "all" && !(await reviews(c))) {
      throw new HTTPException(403, {
        message: "Missing suggestion:manage to see every idea",
      });
    }
    return c.json(
      await listSuggestions(
        callerOf(c),
        query,
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(createRouteDef, async (c) => {
    const id = await createSuggestion(callerOf(c), c.req.valid("json"));
    return c.json({ id }, 201);
  })
  .openapi(getRoute, async (c) =>
    c.json(await one(c, c.req.valid("param").suggestionId), 200),
  )
  .openapi(withdrawRoute, async (c) => {
    await withdrawSuggestion(callerOf(c), c.req.valid("param").suggestionId);
    return c.json({ success: true as const }, 200);
  })
  .openapi(answerRoute, async (c) => {
    const { suggestionId } = c.req.valid("param");
    await answerSuggestion(callerOf(c), suggestionId, c.req.valid("json"));
    return c.json(await one(c, suggestionId), 200);
  })
  .openapi(closeRoute, async (c) => {
    const { suggestionId } = c.req.valid("param");
    await setSuggestionStatus(callerOf(c), suggestionId, "closed");
    return c.json(await one(c, suggestionId), 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { suggestionId } = c.req.valid("param");
    await setSuggestionStatus(callerOf(c), suggestionId, "open");
    return c.json(await one(c, suggestionId), 200);
  })
  .openapi(convertRoute, async (c) => {
    const { suggestionId } = c.req.valid("param");
    const body = c.req.valid("json");
    await assertProjectPermission(
      c,
      body.projectId,
      { task: ["create"] },
      {
        notFound: "Project not found",
        forbidden: "Missing task:create in the project",
      },
    );
    await convertSuggestion(callerOf(c), suggestionId, body);
    return c.json(await one(c, suggestionId), 200);
  });

export default router;
