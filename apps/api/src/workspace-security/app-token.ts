import { eq } from "drizzle-orm";
import db from "../database";
import { mcpOauthGrantTable } from "../database/schema";
import { type McpAccess, verifyMcpAccessToken } from "../mcp/tokens";
import { liveOAuthApp } from "./oauth-apps";

// A workspace OAuth app's access token at the REST API. It acts as the person
// who connected the app, shaped like a scoped API key (read-only unless they
// allowed changes), and reaches its own workspace only:
// - workspace routes check the workspace in validateWorkspaceAccess and
//   requireWorkspacePermission (a different workspace reads as missing);
// - other routes answer 403 unless they sit under one of the prefixes below,
//   whose routes all resolve a workspace first. A new router stays closed to
//   apps until it is listed here.
// It is never a session: account, sign-in, key and socket routes refuse it.

export type AppAccess = McpAccess & { workspaceId: string; clientId: string };

/** The live app connection behind an access token, or null. */
export async function verifyAppAccessToken(
  token: string,
): Promise<AppAccess | null> {
  const access = await verifyMcpAccessToken(token, "app");
  if (!access) return null;
  const [grant] = await db
    .select({ clientId: mcpOauthGrantTable.clientId })
    .from(mcpOauthGrantTable)
    .where(eq(mcpOauthGrantTable.id, access.grantId))
    .limit(1);
  if (!grant) return null;
  const app = await liveOAuthApp(grant.clientId);
  if (!app) return null;
  return {
    ...access,
    // The app's setting now, not when the person agreed: a code issued before
    // an admin took write access back must not bring it along.
    write: access.write && app.allowWrite,
    workspaceId: app.workspaceId,
    clientId: grant.clientId,
  };
}

const APP_ROUTE_PREFIXES = [
  "/api/project/",
  "/api/task/",
  "/api/column/",
  "/api/label/",
  "/api/comment/",
  "/api/time-entry/",
  "/api/cycle/",
  "/api/module/",
  "/api/view/",
  "/api/custom-field/",
  "/api/page/",
  "/api/intake/",
  "/api/estimate/",
  "/api/items/",
  "/api/inventory/",
  "/api/purchasing/",
  "/api/production/",
  "/api/work-instructions/",
  "/api/quality/",
  "/api/maintenance/",
  "/api/lots/",
  "/api/customers/",
  "/api/sales/",
  "/api/service/",
  "/api/people/",
  "/api/scheduling/",
  "/api/workspace/",
  // Who the app acts for (oauth/index.ts).
  "/api/oauth/app-session",
] as const;

// Never, even under an allowed prefix.
const APP_ROUTE_REFUSED = [
  "/api/project-template",
  "/api/workspace-backup",
  "/api/workspace-restore",
  "/api/workspace-automation",
] as const;

// The workspace's own administration: deleting it, switching its type, its
// sign-in security, apps, domains, roles, webhooks, extensions, shared
// devices and audit log.
const APP_WORKSPACE_ADMIN =
  /^\/api\/workspace\/[^/]+\/(deletion|kind|security|domains|oauth-apps|roles?|webhooks?|extensions?|shared-devices?|audit-log)(\/|$)/;

// How the workspace is set up: an app may read it, never change it, whatever
// the person it acts for may do. Settings, approval rules, apps, numbering,
// company details, record fields, setup and sample data, and groups.
const APP_WORKSPACE_SETUP =
  /^\/api\/workspace\/[^/]+\/(settings|approval-polic(?:y|ies)|apps?|numbering|company-profile|record-fields?|starter|sample-plant|implementation|groups?)(\/|$)/;

// Workspace routes only with a workspace id in the path, so the list of the
// person's other workspaces stays out of reach.
const APP_WORKSPACE_ROUTE = /^\/api\/workspace\/[^/]+(\/|$)/;

const isRead = (method: string) => method === "GET" || method === "HEAD";

export function appRouteAllowed(path: string, method: string): boolean {
  if (APP_ROUTE_REFUSED.some((prefix) => path.startsWith(prefix))) return false;
  if (APP_WORKSPACE_ADMIN.test(path)) return false;
  if (!isRead(method) && APP_WORKSPACE_SETUP.test(path)) return false;
  if (path.startsWith("/api/workspace") && !APP_WORKSPACE_ROUTE.test(path)) {
    return false;
  }
  return APP_ROUTE_PREFIXES.some(
    (prefix) => path === prefix.replace(/\/$/, "") || path.startsWith(prefix),
  );
}
