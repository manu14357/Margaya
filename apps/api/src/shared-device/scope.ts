// What a person can do on a shared device. Their own role still applies; this
// is a ceiling on top of it, checked by every requireWorkspacePermission
// (the device session carries it in the shape of a scoped API key).
// Routine work only: no deleting work (see DEVICE_DELETES), no settings,
// members, roles, invitations, analytics, audit log or AI.
export const SHARED_DEVICE_PERMISSIONS: Record<string, string[]> = {
  project: ["read"],
  task: ["create", "read", "update", "assign"],
  // Only to show the request a task came from: the intake queue itself and
  // triage stay off the device's routes.
  intake: ["read"],
  label: ["read"],
  workspace: ["read"],
  cycle: ["read"],
  module: ["read"],
  view: ["read"],
  // The asset and location register, read only (a QR code on a machine
  // opens its page); linking tasks to assets needs asset:update, not here.
  asset: ["read"],
  // The Maintenance app's floor side: see orders and which machines are down,
  // and report a problem. An order's work (start, stop, notes, photos, time)
  // is its task's, above. Changing the record, plans, lists and settings is
  // not floor work.
  maintenance: ["read", "create"],
  work_center: ["read"],
  // The Inventory app's floor Scan page: look stock up, move it between bins
  // and record count results. The routes below name what that takes; never
  // stock:adjust, so nothing on a device adjusts stock or posts a count.
  stock: ["read", "move", "count"],
};

export type SharedDeviceRef = {
  id: string;
  name: string;
  workspaceId: string;
  projectIds: string[] | null;
};

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

// Deleting on a device. A device is a tablet anyone can pick up while it is
// unlocked, so it deletes nothing that records work or that someone else put
// on: no tasks, comments, attachments, time entries, links or relations
// between tasks, repeat rules, labels, views, fields or projects, the
// person's own included (they do that from their own account, or a
// supervisor does it for a floor operator). It may only take back what is
// the person's own by nature: their reaction, their subscription, and an
// inspection run they started that was never signed off (the API keeps
// signed-off runs and, on a device, lets only the performer delete). Every
// other DELETE answers 403 here, before the route's own checks.
const DEVICE_DELETES = [
  /^\/api\/reaction\/(?:task|comment)\/[^/]+\/[^/]+$/,
  /^\/api\/subscription\/task\/[^/]+$/,
  /^\/api\/inspection\/run\/[^/]+$/,
];

/** Whether a device session may make this DELETE (see DEVICE_DELETES). */
export function sharedDeviceDeleteAllowed(path: string): boolean {
  return DEVICE_DELETES.some((pattern) => pattern.test(path));
}

// The API areas a device session may call at all; anything else (account,
// keys, notifications across workspaces, admin, billing, integrations,
// imports and exports, AI, pages, whiteboards) answers 403. Each area below
// resolves its workspace through validateWorkspaceAccess, which keeps the
// session in the device's workspace, and its permissions through
// requireWorkspacePermission, which applies the ceiling above.
const WORK_AREAS = [
  "project",
  "task",
  "column",
  "activity",
  "comment",
  "label",
  "time-entry",
  "task-relation",
  "task-link",
  "task-attachment",
  "custom-field",
  "reaction",
  "subscription",
  "view",
  "task-query",
  "search",
];
const WORK_AREA = new RegExp(`^/api/(${WORK_AREAS.join("|")})(/|$)`);
// Moving data out of or into a project in bulk is not floor work.
const BULK_TRANSFER = /^\/api\/task\/(export|import)\//;
// Project and user sockets; not the page or whiteboard editors.
const SOCKET = /^\/api\/ws\/(?!page\/|whiteboard\/)[^/]+$/;

// Inspections: recording runs (start, answer, sign off, amend, follow-ups,
// discarding an unfinished run; the API keeps signed-off runs) and
// reading checklists. Not editing checklists, and no CSV exports: a file
// downloaded on a shared tablet stays there for the next person.
const INSPECTION = /^\/api\/inspection(\/|$)/;
const INSPECTION_CHECKLISTS =
  /^\/api\/inspection\/(?:checklist\/|project\/[^/]+\/checklists$)/;
const INSPECTION_EXPORT = /^\/api\/inspection\/project\/[^/]+\/runs\/export$/;

function inspectionAllowed(path: string, safe: boolean) {
  if (INSPECTION_EXPORT.test(path)) return false;
  if (INSPECTION_CHECKLISTS.test(path)) return safe;
  return true;
}

// The asset register: reading items, their history and a task's assets.
const ASSET_REGISTER = /^\/api\/asset-register(\/|$)/;
const ASSET_EXPORT = /\/export$/;

// A task's other panels: its repeat rule, its links to connected issue
// trackers (never the integration's settings) and the request it came from.
const TASK_PANEL_READS = /^\/api\/(?:external-link\/task|intake\/task)\/[^/]+$/;
const TASK_RECURRENCE = /^\/api\/task-recurrence\/[^/]+$/;

// Approvals: reading them, asking for one, withdrawing one's own request and
// deciding as a named approver. The decision stays the unlocked person's own
// act (task-approval/index.ts). Not reopening a locked task or changing the
// project's approval settings.
const TASK_APPROVAL = /^\/api\/task-approval(\/|$)/;
const TASK_APPROVAL_ACTION =
  /^\/api\/task-approval\/task\/[^/]+(?:\/(?:decision|cancel))?$/;

// The unlocked person's own notifications, read and triaged in the device's
// workspace; the inbox narrows them to its tasks
// (notification/resource-access.ts).
// Not the list across workspaces, deleting, or desktop alerts.
const NOTIFICATION_INBOX = /^\/api\/notification\/(?:inbox|counts)$/;
const NOTIFICATION_READ_ALL = "/api/notification/read-all";
const NOTIFICATION_STATE =
  /^\/api\/notification\/[^/]+\/(?:read|unread|archive|unarchive|snooze|unsnooze)$/;

// Maintenance: the orders, work centers, failure modes to pick from, whether
// floor reports are on and the scoreboard; and one write, the floor report.
// No raising office orders, plans, KPIs, editing or exports.
const MAINTENANCE_READS = [
  /^\/api\/maintenance\/workspace\/[^/]+\/(?:orders|work-centers|failure-modes|settings|scoreboard)$/,
  /^\/api\/maintenance\/(?:orders|task|work-centers)\/[^/]+$/,
  /^\/api\/maintenance\/(?:work-centers|assets)\/[^/]+\/summary$/,
];
const MAINTENANCE_REQUEST = /^\/api\/maintenance\/workspace\/[^/]+\/requests$/;

function maintenanceAllowed(upper: string, path: string, safe: boolean) {
  if (safe) return MAINTENANCE_READS.some((pattern) => pattern.test(path));
  return upper === "POST" && MAINTENANCE_REQUEST.test(path);
}

// Stock: exactly the calls of the floor Scan page, in the device's own
// workspace. Reads: what a code names, what a bin holds, where an item is,
// the counts and their places. Writes: one move between bins and one count
// result. Everything else of the Inventory and Purchasing apps answers 403,
// also where the person's own role could: documents, adjustments, voids,
// starting, finishing or posting a count, CSV files in or out (a download
// stays on the tablet for the next person), bins, rules and settings.
const STOCK_FLOOR_READS = [
  /^\/scan(?:\/(?:bins|items)\/[^/]+)?$/,
  /^\/counts(?:\/[^/]+(?:\/lines)?)?$/,
];
const STOCK_FLOOR_WRITES = [/^\/moves$/, /^\/counts\/[^/]+\/entries$/];

function stockAllowed(
  upper: string,
  path: string,
  safe: boolean,
  device: Pick<SharedDeviceRef, "workspaceId">,
) {
  const own = `/api/inventory/${device.workspaceId}`;
  if (!path.startsWith(`${own}/`)) return false;
  const route = path.slice(own.length);
  const routes = safe
    ? STOCK_FLOOR_READS
    : upper === "POST"
      ? STOCK_FLOOR_WRITES
      : [];
  return routes.some((pattern) => pattern.test(route));
}

function taskApprovalAllowed(upper: string, path: string, safe: boolean) {
  if (safe) return true;
  return upper === "POST" && TASK_APPROVAL_ACTION.test(path);
}

function notificationAllowed(
  upper: string,
  path: string,
  workspaceId: string | null | undefined,
  device: Pick<SharedDeviceRef, "workspaceId">,
) {
  const inDevice = workspaceId === device.workspaceId;
  if (NOTIFICATION_INBOX.test(path)) return upper === "GET" && inDevice;
  if (path === NOTIFICATION_READ_ALL) return upper === "PATCH" && inDevice;
  return NOTIFICATION_STATE.test(path) && upper === "PATCH";
}

/** Whether a device session may make this request at all. */
export function sharedDeviceRouteAllowed(
  method: string,
  path: string,
  device: Pick<SharedDeviceRef, "workspaceId">,
  query: { workspaceId?: string | null } = {},
): boolean {
  const upper = method.toUpperCase();
  const safe = SAFE.has(upper);
  if (upper === "DELETE") return sharedDeviceDeleteAllowed(path);
  if (path === "/api/shared-device/session") return true;
  if (path === "/api/config" || path.startsWith("/api/config/")) return safe;
  if (SOCKET.test(path)) return safe;
  if (WORK_AREA.test(path)) return !BULK_TRANSFER.test(path);
  if (INSPECTION.test(path)) return inspectionAllowed(path, safe);
  if (ASSET_REGISTER.test(path)) return safe && !ASSET_EXPORT.test(path);
  if (path.startsWith("/api/maintenance/")) {
    return maintenanceAllowed(upper, path, safe);
  }
  if (path.startsWith("/api/inventory/")) {
    return stockAllowed(upper, path, safe, device);
  }
  if (TASK_PANEL_READS.test(path)) return safe;
  if (TASK_RECURRENCE.test(path)) return true;
  if (TASK_APPROVAL.test(path)) return taskApprovalAllowed(upper, path, safe);
  if (path.startsWith("/api/notification/")) {
    return notificationAllowed(upper, path, query.workspaceId, device);
  }
  // The device's own workspace: who is in it and what the person may do.
  const workspace =
    /^\/api\/workspace\/([^/]+)\/(members|permissions)(\/|$)/.exec(path);
  if (workspace) return safe && workspace[1] === device.workspaceId;
  // Which apps are on; not their settings.
  if (path === `/api/workspace/${device.workspaceId}/apps`) return safe;
  if (path === "/api/user/preferences" || path === "/api/user/timezone") {
    return safe;
  }
  return false;
}

// Workspace-wide reads (no project named) that a device limited to some
// projects may still make; each narrows its answer to the device's projects
// or holds nothing of any project. Anything else that names no project is
// refused, so a read that doesn't narrow fails closed.
const PROJECT_LIMITED_WORKSPACE_READS = [
  /^\/api\/project\/?$/,
  /^\/api\/project\/access\/mine$/,
  /^\/api\/task-approval\/mine$/,
  // Narrowed to the device's tasks (notification/resource-access.ts).
  /^\/api\/notification\/(?:inbox|counts)$/,
  /^\/api\/workspace\/[^/]+\/(?:members(?:\/[^/]+)?|permissions)$/,
  /^\/api\/label\/workspace\/[^/]+$/,
  /^\/api\/time-entry\/running$/,
  /^\/api\/search\/?$/,
  /^\/api\/activity\/(?:mine|member\/[^/]+)$/,
  /^\/api\/view\/built-in$/,
  /^\/api\/asset-register\/(?:workspace\/[^/]+|[^/]+(?:\/history)?)$/,
  /^\/api\/workspace\/[^/]+\/apps$/,
  // Orders and their counts narrow to the device's projects; work centers,
  // their down state and failure modes belong to no project, and the
  // settings name the request project only to whoever can see it.
  ...MAINTENANCE_READS,
];

/**
 * Whether a device limited to projects may make a workspace-wide request. The
 * list of views passes for one of the device's own projects only.
 */
export function projectLimitedDeviceReadAllowed(
  method: string,
  path: string,
  query: { projectId?: string | null },
  device: Pick<SharedDeviceRef, "projectIds">,
): boolean {
  // The one write without a project in its path: the floor report looks its
  // project up and checks it against the device's projects itself.
  if (method.toUpperCase() === "POST") return MAINTENANCE_REQUEST.test(path);
  if (!SAFE.has(method.toUpperCase()) || method.toUpperCase() === "OPTIONS") {
    return false;
  }
  if (/^\/api\/view\/?$/.test(path)) {
    return Boolean(
      query.projectId && device.projectIds?.includes(query.projectId),
    );
  }
  return PROJECT_LIMITED_WORKSPACE_READS.some((pattern) => pattern.test(path));
}

/**
 * The scope a device session carries through the request, shaped like a
 * scoped API key so every check that limits keys limits it too. It has no
 * key row, hence the empty id; `sharedDevice` tells it apart.
 */
export function sharedDeviceKey(userId: string, device: SharedDeviceRef) {
  const projectIds = device.projectIds?.length ? device.projectIds : null;
  // Stock belongs to no project, so a device limited to some projects has
  // none of it.
  const { stock: _stock, ...withoutStock } = SHARED_DEVICE_PERMISSIONS;
  return {
    id: "",
    userId,
    enabled: true,
    permissions: projectIds ? withoutStock : SHARED_DEVICE_PERMISSIONS,
    projectIds,
    readOnly: false,
    agentRun: null,
    sharedDevice: device,
  };
}
