import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireUserSession } from "../utils/require-user-session";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  addWorkspaceDomain,
  listWorkspaceDomains,
  removeWorkspaceDomain,
  updateWorkspaceDomain,
  verifyWorkspaceDomain,
} from "./domains";
import {
  createOAuthApp,
  deleteOAuthApp,
  listOAuthApps,
  rotateOAuthAppSecret,
  updateOAuthApp,
} from "./oauth-apps";
import {
  deletedRecordSchema,
  oauthAppListSchema,
  oauthAppSchema,
  oauthAppWithSecretSchema,
  workspaceDomainListSchema,
  workspaceDomainSchema,
  workspaceSecuritySchema,
} from "./response";
import {
  addDomainBody,
  createOAuthAppBody,
  domainParam,
  oauthAppParam,
  securityWorkspaceParam,
  updateDomainBody,
  updateOAuthAppBody,
  updateSecurityBody,
} from "./schema";
import { loadWorkspaceSecurity, saveWorkspaceSecurity } from "./settings";
import "./events";

// Sign-in security of a workspace, mounted under /workspace (chained onto the
// workspace router): the idle lock, email domains proven by DNS that may
// auto-join people, and OAuth apps. Reading the idle lock is for every member;
// everything else needs workspace:manage_settings, and changes need a signed-in
// session (API keys and app tokens are refused: they must not mint secrets or
// widen who gets in).

const TAGS = ["Workspaces"];
const read = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ workspace: ["read"] }),
] as const;
const manage = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ workspace: ["manage_settings"] }),
] as const;
const manageInSession = [...manage, requireUserSession] as const;

const forbidden = errorResponse(
  "No workspace access, missing workspace:manage_settings, or not a signed-in session",
);
const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const getSecurityRoute = createRoute({
  method: "get",
  operationId: "getWorkspaceSecurity",
  path: "/{workspaceId}/security",
  tags: TAGS,
  summary: "Get the workspace's sign-in security",
  description:
    "The idle lock: how many minutes without a key press, click, touch or scroll before every tab of the workspace covers itself and asks for the person's password or a passkey. Every member reads it, since their own tabs follow it. Needs workspace:read.",
  middleware: [...read] as const,
  request: { params: securityWorkspaceParam },
  responses: {
    200: jsonResponse("The settings", workspaceSecuritySchema),
    403: errorResponse("No workspace access"),
  },
});

const updateSecurityRoute = createRoute({
  method: "patch",
  operationId: "updateWorkspaceSecurity",
  path: "/{workspaceId}/security",
  tags: TAGS,
  summary: "Change the idle lock",
  description:
    "Turns the idle lock on with a number of minutes, or off with null. Open tabs pick it up at once. The lock covers the screen; the session stays signed in. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...manageInSession] as const,
  request: {
    params: securityWorkspaceParam,
    body: json(updateSecurityBody),
  },
  responses: {
    200: jsonResponse("The settings", workspaceSecuritySchema),
    400: errorResponse("Not one of the offered times"),
    403: forbidden,
  },
});

const listDomainsRoute = createRoute({
  method: "get",
  operationId: "listWorkspaceDomains",
  path: "/{workspaceId}/domains",
  tags: TAGS,
  summary: "List the workspace's email domains",
  description:
    "Email domains the workspace claims, each with the DNS TXT record that proves it, whether it is verified, whether people on it join automatically and with which role, and whether a single sign-on connection of the server covers it. Needs workspace:manage_settings.",
  middleware: [...manage] as const,
  request: { params: securityWorkspaceParam },
  responses: {
    200: jsonResponse("The domains", workspaceDomainListSchema),
    403: forbidden,
  },
});

const addDomainRoute = createRoute({
  method: "post",
  operationId: "addWorkspaceDomain",
  path: "/{workspaceId}/domains",
  tags: TAGS,
  summary: "Claim an email domain",
  description:
    "Adds a domain as pending and returns the TXT record to publish at its DNS: name `_margaya-challenge.<domain>`, value `margaya-domain-verification=<token>`. Nothing happens for people on it until it is verified and joining is turned on. At most 20 domains. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...manageInSession] as const,
  request: { params: securityWorkspaceParam, body: json(addDomainBody) },
  responses: {
    200: jsonResponse("The new domain", workspaceDomainSchema),
    400: errorResponse("Not a domain name"),
    422: errorResponse("The workspace has the most domains it can have"),
    403: forbidden,
    409: errorResponse("The domain is already on the list"),
  },
});

const verifyDomainRoute = createRoute({
  method: "post",
  operationId: "verifyWorkspaceDomain",
  path: "/{workspaceId}/domains/{domainId}/verify",
  tags: TAGS,
  summary: "Check a domain's DNS record",
  description:
    "Looks the TXT record up now. Found: the domain is verified. Not found or different: it stays pending with lastCheckError NOT_FOUND, MISMATCH or DNS_ERROR (DNS changes can take a while to show). A verified domain whose record went missing is looked up again the same way. A domain belongs to one workspace: one another workspace already verified answers 409. Ten checks a minute per workspace. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...manageInSession] as const,
  request: { params: domainParam },
  responses: {
    200: jsonResponse("The domain after the check", workspaceDomainSchema),
    403: forbidden,
    404: errorResponse("Domain not found"),
    409: errorResponse("Another workspace verified this domain"),
    429: errorResponse("Too many checks; retry after the Retry-After seconds"),
  },
});

const updateDomainRoute = createRoute({
  method: "patch",
  operationId: "updateWorkspaceDomain",
  path: "/{workspaceId}/domains/{domainId}",
  tags: TAGS,
  summary: "Change who joins through a domain",
  description:
    "Turns automatic joining on or off and picks the role (member or viewer). With it on, a person whose verified email address is on the domain becomes part of the workspace the next time they sign in, once: someone removed later is not added back. Guests, agents and floor operators never join this way. Only a verified domain whose DNS record is still there can turn it on. The server looks the record up once a day and turns joining off after three days without it. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...manageInSession] as const,
  request: { params: domainParam, body: json(updateDomainBody) },
  responses: {
    200: jsonResponse("The domain", workspaceDomainSchema),
    400: errorResponse("The domain is not verified yet"),
    403: forbidden,
    404: errorResponse("Domain not found"),
  },
});

const removeDomainRoute = createRoute({
  method: "delete",
  operationId: "removeWorkspaceDomain",
  path: "/{workspaceId}/domains/{domainId}",
  tags: TAGS,
  summary: "Remove an email domain",
  description:
    "Stops automatic joining through it. People who already joined stay. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...manageInSession] as const,
  request: { params: domainParam },
  responses: {
    200: jsonResponse("The removed domain", deletedRecordSchema),
    403: forbidden,
    404: errorResponse("Domain not found"),
  },
});

const APP_NOTE =
  " An app signs people in through the OAuth authorization server at /api/mcp/authorize and /api/mcp/token (code flow with PKCE S256 and its client secret), and its access token works at the REST API inside this workspace only, with the person's rights, read-only unless the app allows changes and the person agreed. GET /api/oauth/app-session tells it who it acts for.";

const listAppsRoute = createRoute({
  method: "get",
  operationId: "listOAuthApps",
  path: "/{workspaceId}/oauth-apps",
  tags: TAGS,
  summary: "List the workspace's OAuth apps",
  description: `Apps registered in the workspace, with their client ids and how many people have connected them. Secrets are never returned. Needs workspace:manage_settings.${APP_NOTE}`,
  middleware: [...manage] as const,
  request: { params: securityWorkspaceParam },
  responses: {
    200: jsonResponse("The apps", oauthAppListSchema),
    403: forbidden,
  },
});

const createAppRoute = createRoute({
  method: "post",
  operationId: "createOAuthApp",
  path: "/{workspaceId}/oauth-apps",
  tags: TAGS,
  summary: "Register an OAuth app",
  description: `Creates an app with a client id and a client secret, shown this once. At most 25 apps. Needs workspace:manage_settings and a signed-in session.${APP_NOTE}`,
  middleware: [...manageInSession] as const,
  request: { params: securityWorkspaceParam, body: json(createOAuthAppBody) },
  responses: {
    200: jsonResponse("The app and its secret", oauthAppWithSecretSchema),
    400: errorResponse("An unsafe redirect address"),
    422: errorResponse("The workspace has the most apps it can have"),
    403: forbidden,
    429: errorResponse("Too many changes; retry after the Retry-After seconds"),
  },
});

const updateAppRoute = createRoute({
  method: "patch",
  operationId: "updateOAuthApp",
  path: "/{workspaceId}/oauth-apps/{appId}",
  tags: TAGS,
  summary: "Change an OAuth app",
  description:
    "Renames it, changes its redirect addresses, allows or stops changes, or turns it off and on. Turning it off, or stopping changes, ends its connections. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...manageInSession] as const,
  request: { params: oauthAppParam, body: json(updateOAuthAppBody) },
  responses: {
    200: jsonResponse("The app", oauthAppSchema),
    400: errorResponse("An unsafe redirect address"),
    403: forbidden,
    404: errorResponse("App not found"),
    429: errorResponse("Too many changes; retry after the Retry-After seconds"),
  },
});

const rotateAppSecretRoute = createRoute({
  method: "post",
  operationId: "rotateOAuthAppSecret",
  path: "/{workspaceId}/oauth-apps/{appId}/rotate-secret",
  tags: TAGS,
  summary: "Make a new client secret",
  description:
    "The old secret stops at once; connections stay. The new one is shown this once. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...manageInSession] as const,
  request: { params: oauthAppParam },
  responses: {
    200: jsonResponse("The app and its new secret", oauthAppWithSecretSchema),
    403: forbidden,
    404: errorResponse("App not found"),
    429: errorResponse("Too many changes; retry after the Retry-After seconds"),
  },
});

const deleteAppRoute = createRoute({
  method: "delete",
  operationId: "deleteOAuthApp",
  path: "/{workspaceId}/oauth-apps/{appId}",
  tags: TAGS,
  summary: "Delete an OAuth app",
  description:
    "Deletes the app and ends every connection to it. Needs workspace:manage_settings and a signed-in session.",
  middleware: [...manageInSession] as const,
  request: { params: oauthAppParam },
  responses: {
    200: jsonResponse("The deleted app", deletedRecordSchema),
    403: forbidden,
    404: errorResponse("App not found"),
    429: errorResponse("Too many changes; retry after the Retry-After seconds"),
  },
});

const workspaceSecurity = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(getSecurityRoute, async (c) =>
    c.json(await loadWorkspaceSecurity(c.req.valid("param").workspaceId), 200),
  )
  .openapi(updateSecurityRoute, async (c) =>
    c.json(
      await saveWorkspaceSecurity({
        workspaceId: c.req.valid("param").workspaceId,
        userId: c.get("userId"),
        idleLockMinutes: c.req.valid("json").idleLockMinutes,
      }),
      200,
    ),
  )
  .openapi(listDomainsRoute, async (c) =>
    c.json(await listWorkspaceDomains(c.req.valid("param").workspaceId), 200),
  )
  .openapi(addDomainRoute, async (c) =>
    c.json(
      await addWorkspaceDomain({
        workspaceId: c.req.valid("param").workspaceId,
        userId: c.get("userId"),
        domain: c.req.valid("json").domain,
      }),
      200,
    ),
  )
  .openapi(verifyDomainRoute, async (c) =>
    c.json(await verifyWorkspaceDomain(c.req.valid("param")), 200),
  )
  .openapi(updateDomainRoute, async (c) =>
    c.json(
      await updateWorkspaceDomain({
        ...c.req.valid("param"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(removeDomainRoute, async (c) =>
    c.json(await removeWorkspaceDomain(c.req.valid("param")), 200),
  )
  .openapi(listAppsRoute, async (c) =>
    c.json(await listOAuthApps(c.req.valid("param").workspaceId), 200),
  )
  .openapi(createAppRoute, async (c) =>
    c.json(
      await createOAuthApp({
        workspaceId: c.req.valid("param").workspaceId,
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(updateAppRoute, async (c) =>
    c.json(
      await updateOAuthApp({
        ...c.req.valid("param"),
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(rotateAppSecretRoute, async (c) =>
    c.json(
      await rotateOAuthAppSecret({
        ...c.req.valid("param"),
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(deleteAppRoute, async (c) =>
    c.json(
      await deleteOAuthApp({
        ...c.req.valid("param"),
        userId: c.get("userId"),
      }),
      200,
    ),
  );

export default workspaceSecurity;
