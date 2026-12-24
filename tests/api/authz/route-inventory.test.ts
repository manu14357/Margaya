import { describe, expect, it, vi } from "vitest";

// Loading the whole app needs a secret; CI has no .env to read one from.
vi.stubEnv("AUTH_SECRET", "route-inventory-secret-of-32-characters");

vi.mock("../../../apps/api/src/database", async () => ({
  default: {},
  schema: await import("../../../apps/api/src/database/schema"),
}));

const { createApp } = await import("../../../apps/api/src/index");
const { openReadAreas } = await import("../../../apps/api/src/api-key/scope");
const { WORKSPACE_PERMISSION_GUARD } = await import(
  "../../../apps/api/src/utils/require-workspace-permission"
);

// Every mounted route must carry a requireWorkspacePermission guard, or be
// listed here with the reason it needs none. The list is read against the
// router, so a new route without a guard fails until someone either guards
// it or adds it here after checking how it is protected.
//
// A rule is "METHOD /path" for one route, or "/prefix*" for every method
// and path under a prefix. Paths use the router's ":param" syntax.
const ALLOWED: readonly (readonly [match: string, why: string])[] = [
  // --- Not workspace data: platform, sign-in, discovery ---------------------
  ["/.well-known/*", "Public discovery documents"],
  ["/api/.well-known/*", "Public discovery documents"],
  [
    "/api/auth/*",
    "Better Auth; organization and role routes check rights in auth.ts hooks",
  ],
  [
    "/api/mcp*",
    "MCP OAuth and transport; tools call the guarded REST routes with the caller's credential",
  ],
  [
    "POST /api/a2a",
    "A2A calls the guarded REST routes with the caller's credential",
  ],
  ["/api/oauth/*", "OAuth id token for the signed-in user"],
  ["GET /api/config", "Public instance configuration"],
  ["/api/health*", "Health checks"],
  ["GET /api/metrics", "Prometheus metrics, behind MARGAYA_METRICS_TOKEN"],
  ["GET /api/openapi", "The API document"],
  ["GET /api/instance/status", "Public instance status"],
  ["GET /api/webhook/events", "Static event catalogue"],
  ["/api/instance-admin/*", "requireInstanceAdmin"],
  ["/api/ai/instance/*", "requireUserSession + requireInstanceAdmin"],
  ["/api/feedback*", "The caller's own product feedback"],

  // --- Public links and signed callbacks ------------------------------------
  ["/api/public-board/*", "Public board token"],
  [
    "/api/public-customer/*",
    "Customer link token; rechecks the maker's rights (share-link/public.ts)",
  ],
  ["/api/public-supplier/*", "Supplier link token"],
  [
    "POST /api/csp-report",
    "Signed-out browser reports: size-capped, rate-limited, logged as fixed fields",
  ],
  ["/api/public-form/*", "Public form token"],
  ["/api/public-page/*", "Public page token"],
  ["/api/public-project/*", "Published project only"],
  ["/api/public-whiteboard/*", "Public whiteboard token"],
  ["/api/wallboard-screen/*", "Wallboard screen token"],
  ["POST /api/machine-push", "Machine source key (machine-signal/push.ts)"],
  ["PUT /api/storage/upload/:token", "Signed upload token"],
  [
    "GET /api/storage/source/:token",
    "Signed short-lived token, read by the geometry service (storage/upload-token.ts)",
  ],
  [
    "GET /api/geometry/models/:modelId",
    "modelAccess: only people who may open the model's file (geometry/access.ts)",
  ],
  [
    "GET /api/geometry/models/:modelId/dimensions",
    "modelAccess: only people who may open the model's file (geometry/access.ts)",
  ],
  [
    "GET /api/geometry/models/:modelId/web",
    "modelAccess: only people who may open the model's file (geometry/access.ts)",
  ],
  [
    "GET /api/geometry/models/:modelId/poster",
    "modelAccess: only people who may open the model's file (geometry/access.ts)",
  ],
  [
    "POST /api/geometry/models/:modelId/rebuild",
    "modelAccess: only people who may open the model's file (geometry/access.ts)",
  ],
  [
    "POST /api/geometry/models/:modelId/interference",
    "modelAccess: only people who may open the model's file (geometry/access.ts)",
  ],
  ["POST /api/intake-email/inbound", "Inbound mail secret"],
  ["POST /api/github-integration/webhook", "GitHub webhook signature"],
  ["GET /api/github-integration/app-info", "Public app name"],
  [
    "POST /api/gitea-integration/webhook/:integrationId",
    "Gitea webhook signature",
  ],
  [
    "POST /api/slack/events/:workspaceId",
    "Slack signing secret, checked first (slack-app/http.ts)",
  ],
  ["POST /api/billing/webhook", "Billing provider signature"],
  [
    "GET /api/calendar-feed/:token/feed.ics",
    "Hashed feed token; membership and hidden projects rechecked per read",
  ],
  [
    "GET /api/asset/:id",
    "authorizeAssetAccess (403 read as 404) or a published board",
  ],
  ["GET /api/asset/:id/inline", "Signed short-lived link"],
  ["GET /api/shared-device/device", "Enrolled device cookie"],
  [
    "POST /api/shared-device/device/badge",
    "Enrolled device cookie; unlocks nothing alone",
  ],
  [
    "GET /api/shared-device/session",
    "404 unless the request is a shared-device session",
  ],
  [
    "/api/shared-device/pin*",
    "requireUserSession; the caller's own PIN and badge",
  ],

  // --- The caller's own things ---------------------------------------------
  ["/api/user/*", "The signed-in user's own account"],
  ["/api/api-key*", "The caller's own API keys (user session)"],
  [
    "/api/notification*",
    "The caller's own notifications and preferences; resource-access.ts filters by visibility",
  ],
  [
    "/api/invitation/*",
    "The caller's own invitations, or a public invitation id",
  ],
  [
    "/api/favorite*",
    "The caller's own favorites; hidden and trashed entities left out",
  ],
  ["GET /api/recent-visit", "The caller's own visits"],
  ["/api/task-draft*", "The caller's own drafts (draftAccess)"],
  ["/api/import-run/*", "importRunAccess: only the person who started the run"],
  [
    "/api/workspace-restore*",
    "requireUserSession; the caller's own restore runs, into a new workspace",
  ],
  ["/api/slack-app/links*", "requireUserSession; the caller's own Slack links"],
  [
    "/api/signatures/me/image*",
    "requireUserSession; the caller's own signature picture",
  ],
  [
    "DELETE /api/calendar-feed/:id",
    "requireUserSession; the caller's own feed",
  ],
  [
    "POST /api/ai/build/undo",
    "Undo token bound to the user and workspace that applied it",
  ],
  [
    "POST /api/ai/chat/undo",
    "Undo token bound to the user and workspace that applied it",
  ],

  // --- Workspace reads every member may make --------------------------------
  [
    "GET /api/workspace/:workspaceId/members",
    "Member directory; emails follow memberEmailVisibility",
  ],
  [
    "GET /api/workspace/:workspaceId/members/:userId",
    "Member directory; emails follow memberEmailVisibility",
  ],
  [
    "GET /api/workspace/:workspaceId/permissions",
    "The caller's own permissions",
  ],
  [
    "GET /api/workspace/:workspaceId/settings",
    "Time zone, working days, holidays and flags; no secrets",
  ],
  [
    "GET /api/workspace/:workspaceId/deletion",
    "Pending-deletion state; writes need workspace:delete",
  ],
  ["GET /api/workspace/:workspaceId/apps", "Which apps are on"],
  [
    "GET /api/workspace/:workspaceId/apps/:appKey/settings",
    "App options; the registry forbids secrets in them",
  ],
  [
    "GET /api/workspace/:workspaceId/apps/:appKey/setup",
    "Needs the app's readPermission in the handler (module-help)",
  ],
  ["GET /api/workspace/:workspaceId/sites", "Reference data"],
  ["GET /api/workspace/:workspaceId/units", "Reference data"],
  [
    "GET /api/signatures/workspace/:workspaceId/settings",
    "Which steps ask for a signature, so every member's screen can ask",
  ],
  ["GET /api/ai/availability", "Whether AI is on; no settings"],
  [
    "GET /api/ai/agents",
    "Agent list; instructions, budget and spend only with ai:manage",
  ],
  ["GET /api/coding-agent/profiles", "Templates only, no keys"],
  ["GET /api/project-template", "Static template catalogue"],
  ["GET /api/project-template/:id", "Static template catalogue"],
  ["GET /api/project-template/starters", "Static template catalogue"],
  [
    "POST /api/project-template/project/:projectId/remove-sample-data",
    "fromProject; task:delete, or task:create for whoever applied the template (sample.ts)",
  ],
  [
    "GET /api/billing/:workspaceId",
    "User session + membership; plan and seats only",
  ],
  [
    "POST /api/billing/:workspaceId/checkout",
    "requireBillingManager (owners and admins)",
  ],
  [
    "POST /api/billing/:workspaceId/portal",
    "requireBillingManager (owners and admins)",
  ],

  // --- Core work: the role's Read switches are held by the resolver ---------
  // (validateWorkspaceAccess, core-read-access.ts), which also hides projects.
  ["GET /api/project", "Filtered with requestHiddenProjectIds"],
  ["GET /api/project/:id", "fromProject; hidden projects answer 404"],
  [
    "GET /api/search",
    "Filtered with requestHiddenProjectIds and readableRecordTypes",
  ],
  ["GET /api/activity/:taskId", "fromTask; hidden projects answer 404"],
  ["GET /api/comment/:taskId", "fromTask; hidden projects answer 404"],
  ["GET /api/comment/:taskId/page", "fromTask; hidden projects answer 404"],
  [
    "GET /api/external-link/task/:taskId",
    "fromTask; hidden projects answer 404",
  ],
  ["GET /api/task-attachment/:taskId", "fromTask; hidden projects answer 404"],
  ["GET /api/task-link/:taskId", "fromTask; hidden projects answer 404"],
  ["GET /api/task-relation/:taskId", "fromTask; hidden projects answer 404"],
  [
    "GET /api/task-relation/project/:projectId",
    "fromProject; hidden projects answer 404",
  ],
  ["GET /api/task/:id", "fromTask; hidden projects answer 404"],
  ["GET /api/task/:id/description", "fromTask; hidden projects answer 404"],
  ["GET /api/task/by-key/:workspaceId/:key", "Hidden projects answer 404"],
  [
    "GET /api/task/description-matches/:projectId",
    "fromProject; hidden projects answer 404",
  ],
  [
    "GET /api/task/export/:projectId",
    "fromProject; hidden projects answer 404",
  ],
  ["GET /api/task/tasks/:projectId", "fromProject; hidden projects answer 404"],
  [
    "PATCH /api/task/bulk",
    "requireBulkTaskPermission: the right per operation (require-task-permission.ts)",
  ],
  ["PUT /api/task/image-upload/:id", "requireTaskUpdateOrOpenRequester"],
  [
    "POST /api/task/image-upload/:id/finalize",
    "requireTaskUpdateOrOpenRequester",
  ],
  ["GET /api/time-entry/:id", "fromTimeEntry; no rates in the answer"],
  ["GET /api/time-entry/task/:taskId", "fromTask; no rates in the answer"],
  ["GET /api/column/:projectId", "fromProject; hidden projects answer 404"],
  ["GET /api/estimate/:projectId", "fromProject; hidden projects answer 404"],
  [
    "GET /api/workflow-rule/:projectId",
    "fromProject; hidden projects answer 404",
  ],
  [
    "GET /api/intake/item/:id",
    "intakeItemAccess; what the caller may see of the queue",
  ],
  [
    "PATCH /api/intake/item/:id",
    "intakeItemAccess; task:update, or the requester of an open request (handler)",
  ],
  [
    "DELETE /api/intake/item/:id",
    "intakeItemAccess; task:delete, or the requester of an open request (handler)",
  ],
  [
    "GET /api/intake/project/:projectId",
    "fromProject; own requests, or all with intake:read",
  ],
  ["GET /api/intake/task/:taskId", "fromTask; hidden projects answer 404"],
  [
    "GET /api/ai/triage/settings/:projectId",
    "fromProject; hidden projects answer 404",
  ],
  ["GET /api/label/:id", "fromLabel; label:read held by the resolver"],
  ["GET /api/label/task/:taskId", "fromTask; label:read held by the resolver"],
  [
    "GET /api/label/workspace/:workspaceId",
    "label:read held by the resolver; hidden projects left out",
  ],
  [
    "PATCH /api/publication/comment/:commentId/visibility",
    "Author with task:update, or project:share to hide (moderation.ts)",
  ],
  [
    "GET /api/discord-integration/project/:projectId",
    "fromProject; the webhook is returned masked",
  ],
  [
    "GET /api/slack-integration/project/:projectId",
    "fromProject; the webhook is returned masked",
  ],
  [
    "GET /api/mattermost-integration/project/:projectId",
    "fromProject; the webhook is returned masked",
  ],
  [
    "GET /api/telegram-integration/project/:projectId",
    "fromProject; the bot token is returned masked",
  ],
  [
    "GET /api/gitea-integration/project/:projectId",
    "fromProject; secrets only with workspace:manage_settings",
  ],
  ["GET /api/github-integration/project/:projectId", "fromProject; no secrets"],
  [
    "GET /api/generic-webhook-integration/project/:projectId",
    "fromProject; masked values only with workspace:manage_settings",
  ],
  [
    "/api/ws/*",
    "Socket routes check the session and project access themselves (ws/index.ts)",
  ],

  [
    "POST /api/signatures/passkey/challenge",
    "requireUserSession; a challenge for the caller's own passkeys",
  ],

  // --- App lists: the list decides the right (list-view/lists.ts) -----------
  [
    "/api/list-view/*",
    "workspaceAccess + assertList: the list's read right for views, its update right for a bulk change",
  ],

  // --- App records: the record type decides the right (app-record/access.ts) -
  [
    "GET /api/printing/workspace/:workspaceId/items/:itemId/gtins",
    "assertRecordAccess: the item's read right",
  ],
  [
    "PUT /api/printing/workspace/:workspaceId/items/:itemId/gtins",
    "assertRecordAccess: the item's update right",
  ],
  [
    "GET /api/signatures/workspace/:workspaceId/records/:recordType/:recordId",
    "assertRecordAccess: the record type's read permission, app on, project visible",
  ],
  [
    "/api/workspace/:workspaceId/records/*",
    "assertRecordAccess: the record type's read or update permission, app on, project visible",
  ],
  [
    "/api/workspace/:workspaceId/record-facts*",
    "Runs the record type's own guarded routes with the caller's credential",
  ],
  [
    "GET /api/workspace/:workspaceId/plant-answers",
    "Runs guarded planning, schedule and order routes with the caller's credential",
  ],
  [
    "/api/workspace/:workspaceId/record-fields/*",
    "assertRecordType: the record type's read permission",
  ],
  [
    "/api/workspace/:workspaceId/record-tags/*",
    "assertRecordType: the record type's read permission",
  ],
  [
    "/api/workspace/:workspaceId/record-files/*",
    "openableFile: assertRecordAccess read, file roles",
  ],
  [
    "GET /api/workspace/:workspaceId/files",
    "listFileLibrary keeps readableRecordTypes only",
  ],
  [
    "GET /api/workspace/:workspaceId/tasks/:taskId/records",
    "fromTaskId + readableRecordTypes",
  ],
  [
    "GET /api/workspace/:workspaceId/share-links",
    "assertMay: the record type's read permission",
  ],
  [
    "POST /api/workspace/:workspaceId/share-links",
    "assertMay: the record type's share permission; refuses links showing hidden prices",
  ],
  [
    "DELETE /api/workspace/:workspaceId/share-links/:linkId",
    "assertMay: the record type's share permission",
  ],

  // --- Manufacturing: any-of guards and own-record rules --------------------
  [
    "GET /api/inventory/:workspaceId/counts",
    "requireStockReadOrCount (stock:read or stock:count)",
  ],
  [
    "GET /api/inventory/:workspaceId/counts/:countId",
    "requireStockReadOrCount; expected quantities only per access.ts",
  ],
  [
    "GET /api/inventory/:workspaceId/counts/:countId/lines",
    "requireStockReadOrCount; expected quantities only per access.ts",
  ],
  [
    "GET /api/inventory/:workspaceId/counts/:countId/export",
    "requireStockReadOrCount; expected quantities only per access.ts",
  ],
  [
    "GET /api/inventory/:workspaceId/scan",
    "requireStockFloor (stock:read, count or move)",
  ],
  [
    "GET /api/inventory/:workspaceId/scan/bins/:binId",
    "requireStockFloor; quantities need stock:read",
  ],
  [
    "GET /api/inventory/:workspaceId/scan/items/:itemId",
    "requireStockFloor; quantities need stock:read",
  ],
  [
    "GET /api/lots/:workspaceId/items/:itemId/lots",
    "requireLotChoice (lot:read, stock:read/move/count or work_order:read)",
  ],
  [
    "GET /api/production/:workspaceId/material-requests",
    "work_order:read or stock:read in the handler; hidden projects left out",
  ],
  [
    "POST /api/production/:workspaceId/material-requests/:requestId/cancel",
    "stock:move, or work_order:report for the asker's own request (handler); hidden projects answer 404",
  ],
  [
    "GET /api/people/:workspaceId/people/:userId",
    "ownOrPeopleRead: the person, or people:read",
  ],
  [
    "GET /api/people/:workspaceId/people/:userId/skills",
    "ownOrSkillRead: the person, or skill:read",
  ],
  [
    "PATCH /api/people/:workspaceId/people/:userId",
    "keyMayUpdate, then the person (own fields), a manager or people:update (profiles.ts)",
  ],
  [
    "GET /api/people/:workspaceId/absences",
    "ownOrPeopleRead: the person's own, or people:read; reasons per access.ts",
  ],
  [
    "POST /api/people/:workspaceId/absences",
    "keyMayUpdate, then assertMayPlan: the person, a manager or people:update",
  ],
  [
    "PATCH /api/people/:workspaceId/absences/:absenceId",
    "keyMayUpdate, then assertMayPlan: the person, a manager or people:update",
  ],
  [
    "DELETE /api/people/:workspaceId/absences/:absenceId",
    "keyMayUpdate, then assertMayPlan: the person, a manager or people:update",
  ],
  [
    "PUT /api/people/:workspaceId/work-center-shifts/:workCenterId",
    "peopleOrCalendar (people:update or calendar:manage)",
  ],
  [
    "GET /api/training/:workspaceId/my",
    "keyMayTrain; a member's own assignments only (training/learner.ts)",
  ],
  [
    "GET /api/training/:workspaceId/my/:assignmentId",
    "keyMayTrain; the caller's own assignment, else 404 (training/learner.ts)",
  ],
  [
    "POST /api/training/:workspaceId/my/:assignmentId/attempts",
    "keyMayTrain; the caller's own assignment, else 404 (training/learner.ts)",
  ],
  [
    "POST /api/training/:workspaceId/my/:assignmentId/read",
    "keyMayTrain; the caller's own assignment, else 404 (training/learner.ts)",
  ],
  [
    "GET /api/training/:workspaceId/people/:userId/completions",
    "ownOrAssign: the person, or training:assign",
  ],
];

const matches = (rule: string, route: string) => {
  if (rule.endsWith("*")) {
    const prefix = rule.slice(0, -1);
    const path = route.slice(route.indexOf(" ") + 1);
    return path.startsWith(prefix);
  }
  return rule === route;
};

describe("route inventory", async () => {
  const { app } = createApp();
  const guarded = new Set<string>();
  const all = new Set<string>();
  for (const route of app.routes) {
    if (route.method === "ALL") continue;
    const key = `${route.method} ${route.path}`;
    all.add(key);
    if (
      (route.handler as unknown as Record<symbol, unknown>)[
        WORKSPACE_PERMISSION_GUARD
      ]
    )
      guarded.add(key);
  }

  it("reads the routes from the router", () => {
    expect(all.size).toBeGreaterThan(1000);
    expect(guarded.size).toBeGreaterThan(1000);
  });

  it("guards every route, or lists it with a reason", () => {
    const open = [...all]
      .filter((route) => !guarded.has(route))
      .filter((route) => !ALLOWED.some(([rule]) => matches(rule, route)));
    expect(open).toEqual([]);
  });

  it("keeps no stale entries in the list", () => {
    const unguarded = [...all].filter((route) => !guarded.has(route));
    const stale = ALLOWED.filter(
      ([rule]) => !unguarded.some((route) => matches(rule, route)),
    ).map(([rule]) => rule);
    expect(stale).toEqual([]);
  });

  // A route that checks its own right may ask for another area than the one
  // named there, and would refuse a key that has it.
  it("holds a custom key's areas only where the route checks none", () => {
    const area = (route: string) =>
      openReadAreas(
        route.slice(route.indexOf(" ") + 1).replace(/:\w+(\{[^}]*\})?/g, "x1"),
      );
    const reads = [...all].filter((route) => route.startsWith("GET "));
    const twice = reads.filter((route) => guarded.has(route) && area(route));
    expect(twice).toEqual([]);

    const held = reads.filter(area);
    expect(held).toContain("GET /api/task/tasks/:projectId");
    expect(held).toContain("GET /api/label/workspace/:workspaceId");
    expect(held.length).toBeGreaterThan(20);
  });

  it("gives every entry a reason", () => {
    for (const [, why] of ALLOWED) expect(why.length).toBeGreaterThan(8);
  });
});
