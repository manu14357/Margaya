import type { RequestApiKey } from "../api-key/scope";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireUserSession } from "../utils/require-user-session";
import getAppSession from "./controllers/get-app-session";
import getIdToken from "./controllers/get-id-token";
import { appSessionSchema, idTokenSchema } from "./response";

const getIdTokenRoute = createRoute({
  middleware: [requireUserSession] as const,
  method: "get",
  operationId: "getOAuthIdToken",
  path: "/id-token",
  tags: ["Authentication"],
  summary: "Get OAuth id token",
  description:
    "Get the id_token for the current user's custom OAuth account. Returns null when the user signed in another way.",
  responses: {
    200: jsonResponse("The id_token if available", idTokenSchema),
  },
});

const getAppSessionRoute = createRoute({
  method: "get",
  operationId: "getOAuthAppSession",
  path: "/app-session",
  tags: ["Authentication"],
  summary: "Who an OAuth app acts for",
  description:
    "For a workspace OAuth app's access token (Authorization: Bearer): the person who connected the app, the app's workspace, and whether they allowed changes. The app's token reaches that workspace only. Any other credential gets 403.",
  responses: {
    200: jsonResponse("The person and the workspace", appSessionSchema),
    403: errorResponse("Not an OAuth app's token"),
  },
});

const oauth = apiRouter()
  .openapi(getIdTokenRoute, async (c) =>
    c.json(await getIdToken(c.get("userId")), 200),
  )
  .openapi(getAppSessionRoute, async (c) => {
    const key = c.get("apiKey") as RequestApiKey | undefined;
    return c.json(
      await getAppSession({
        userId: c.get("userId"),
        workspaceId: key?.appWorkspaceId,
        readOnly: key?.readOnly !== false,
      }),
      200,
    );
  });

export default oauth;
