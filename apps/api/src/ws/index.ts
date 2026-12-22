import { randomUUID } from "node:crypto";
import { isGuestRole } from "@margaya/permissions";
import { and, eq } from "drizzle-orm";
import type { WSContext } from "hono/ws";
import db from "../database";
import { pageTable, workspaceUserTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import type { NotificationCreatedEvent } from "../notification/created-event";
import { mayStayConnected } from "../project/visibility";
import { isRedisConfigured } from "../redis";
import type {
  BroadcastAdapter,
  BroadcastMessage,
  DocBroadcast,
  ProjectBroadcastMessage,
  UserBroadcast,
  UserBroadcastMessage,
} from "./broadcast-adapter";
import {
  CREDENTIAL_ENDED_CLOSE_CODE,
  CREDENTIAL_ENDED_REASON,
  liveCredentialCheck,
  SESSIONS_ENDED_EVENT,
  type SocketCredential,
} from "./credentials";
import { HintThrottle } from "./hint-throttle";
import { InMemoryBroadcastAdapter } from "./in-memory-broadcast-adapter";
import { originWindowId } from "./origin-window";
import { RedisBroadcastAdapter } from "./redis-broadcast-adapter";

const INSTANCE_ID = randomUUID();

type ProjectConnection = {
  ws: WSContext;
  userId: string;
  initiatorId: string;
  /** What the handshake accepted; a socket without one fails every re-check. */
  credential?: SocketCredential;
};

type UserConnection = {
  ws: WSContext;
  credential?: SocketCredential;
  /**
   * A shared device's socket: the one workspace it may hear about. Hints of
   * the person's other workspaces never reach the device.
   */
  workspaceId?: string;
};

// Hints without a workspace that a shared device's socket still gets: they
// concern only the person's own settings. Every other hint without a
// workspace (notifications from anywhere, subscriptions, feedback, ...) is
// dropped there, since it can't be told apart from another workspace's.
const DEVICE_UNSCOPED_HINTS = new Set(["PREFERENCES_UPDATED"]);

/** Whether a user hint may reach the connection. */
export function userHintReaches(
  conn: Pick<UserConnection, "workspaceId">,
  userId: string,
  message: UserBroadcastMessage,
): boolean {
  if (!conn.workspaceId) return true;
  if ("workspaceId" in message) return message.workspaceId === conn.workspaceId;
  if (message.type === "USER_PROFILE_UPDATED") return message.userId === userId;
  return DEVICE_UNSCOPED_HINTS.has(message.type);
}

/**
 * User-scoped connections: tracks WebSocket connections keyed by userId.
 * Used for delivering user-targeted events like NOTIFICATION_CREATED.
 */
const userConnections = new Map<string, Set<UserConnection>>();

export function addUserConnection(
  userId: string,
  ws: WSContext,
  credential?: SocketCredential,
  options: { workspaceId?: string } = {},
) {
  if (!userConnections.has(userId)) {
    userConnections.set(userId, new Set());
  }
  const conn: UserConnection = {
    ws,
    credential,
    ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
  };
  userConnections.get(userId)?.add(conn);
  return conn;
}

/** Open sockets on this instance, for metrics and the health page. */
export function localConnectionCounts(): { project: number; user: number } {
  let project = 0;
  for (const connections of projectConnections.values()) {
    project += connections.size;
  }
  let user = 0;
  for (const connections of userConnections.values()) {
    user += connections.size;
  }
  return { project, user };
}

export function removeUserConnection(userId: string, conn: UserConnection) {
  const connections = userConnections.get(userId);
  if (connections) {
    connections.delete(conn);
    if (connections.size === 0) {
      userConnections.delete(userId);
    }
  }
}

export function broadcastToUser(userId: string, message: UserBroadcastMessage) {
  deliverToLocalUserConnections(userId, message);

  if (!adapter) {
    return;
  }

  void adapter
    .publishToUser({ userId, message, origin: INSTANCE_ID })
    .catch((err) => {
      console.error("Failed to publish a user broadcast:", err);
    });
}

function deliverToLocalUserConnections(
  userId: string,
  message: UserBroadcastMessage,
) {
  const connections = userConnections.get(userId);
  if (!connections) return;

  const payload = JSON.stringify(message);
  for (const conn of connections) {
    if (!userHintReaches(conn, userId, message)) continue;
    try {
      conn.ws.send(payload);
    } catch {
      connections.delete(conn);
    }
  }
  if (connections.size === 0) {
    userConnections.delete(userId);
  }
}

/**
 * Local connections: each instance tracks only its own WebSocket connections.
 */
const projectConnections = new Map<string, Set<ProjectConnection>>();

/**
 * Batching queues and timers local per-instance.
 * They accumulate messages before flushing to the broadcast adapter.
 */
const projectBroadcastQueues = new Map<
  string,
  Map<string, { message: ProjectBroadcastMessage; excludeInitiatorId?: string }>
>();
const projectBroadcastTimeouts = new Map<
  string,
  ReturnType<typeof setTimeout>
>();

let adapter: BroadcastAdapter | null = null;

// --- Subscribe to incoming broadcasts and deliver to local connections ---
export async function initializeWebSocketAdapter() {
  if (adapter) return;

  const nextAdapter = isRedisConfigured()
    ? new RedisBroadcastAdapter()
    : new InMemoryBroadcastAdapter();

  try {
    await nextAdapter.subscribe((msg: BroadcastMessage) => {
      deliverToLocalConnections(
        msg.projectId,
        msg.message,
        msg.excludeInitiatorId,
      );
    });
    await nextAdapter.subscribeToUser((msg: UserBroadcast) => {
      if (msg.origin === INSTANCE_ID) {
        return;
      }
      if (msg.message.type === CREDENTIAL_RECHECK) {
        void closeEndedConnections(msg.userId).catch((err) => {
          console.error("Could not re-check a user's connections:", err);
        });
        return;
      }
      deliverToLocalUserConnections(msg.userId, msg.message);
    });
    // Rooms loaded before the adapter existed.
    for (const pageId of docHandlers.keys()) {
      await nextAdapter.subscribeToDoc(pageId, receiveDocBroadcast);
    }
  } catch (err) {
    await nextAdapter.shutdown().catch(() => {});
    throw err;
  }

  adapter = nextAdapter;
  console.log(`📡 WebSockets Initialized using: "${adapter.constructor.name}"`);
}

export async function shutdownWebSocketAdapter() {
  stopConnectionRechecks();
  const pendingQueues = [...projectBroadcastQueues.entries()];

  for (const timeout of projectBroadcastTimeouts.values()) {
    clearTimeout(timeout);
  }
  projectBroadcastTimeouts.clear();
  projectBroadcastQueues.clear();
  pageContentHints.clear();
  whiteboardContentHints.clear();
  pageLiveContentHints.clear();
  whiteboardLiveContentHints.clear();

  const currentAdapter = adapter;
  if (currentAdapter) {
    await Promise.allSettled(
      pendingQueues.flatMap(([projectId, queue]) =>
        [...queue.values()].map(({ message, excludeInitiatorId }) =>
          currentAdapter.publish({ projectId, message, excludeInitiatorId }),
        ),
      ),
    );
  }

  await currentAdapter?.shutdown();
  adapter = null;
}

// --- Document channel (page collaboration rooms across instances) ---

type DocHandler = (message: DocBroadcast) => void;
const docHandlers = new Map<string, DocHandler>();

/** Drops this instance's own messages and replies meant for another one. */
function receiveDocBroadcast(message: DocBroadcast) {
  if (message.origin === INSTANCE_ID) return;
  if (message.target && message.target !== INSTANCE_ID) return;
  docHandlers.get(message.pageId)?.(message);
}

/** Receives the page's document messages from other instances. */
export async function subscribeToDocBroadcasts(
  pageId: string,
  handler: DocHandler,
) {
  docHandlers.set(pageId, handler);
  await adapter?.subscribeToDoc(pageId, receiveDocBroadcast);
}

export async function unsubscribeFromDocBroadcasts(pageId: string) {
  if (!docHandlers.delete(pageId)) return;
  await adapter?.unsubscribeFromDoc(pageId);
}

/** Sends a document message to the other instances hosting the page. */
export function publishDocBroadcast(message: Omit<DocBroadcast, "origin">) {
  if (!adapter) return;
  void adapter.publishDoc({ ...message, origin: INSTANCE_ID }).catch((err) => {
    console.error(
      `Failed to publish a document message for page ${message.pageId}:`,
      err,
    );
  });
}

/**
 * Access to a restricted project changed (a member removed, the project
 * restricted). Each instance re-checks its own connections to the project
 * and closes those that lost access, so they stop receiving its events; the
 * rest get the hint. It reaches other instances as a project broadcast, so
 * the in-memory and Redis adapters both carry it.
 */
export const PROJECT_ACCESS_CHANGED = "PROJECT_ACCESS_CHANGED";
/** Close code for a project socket whose access was revoked. */
export const PROJECT_ACCESS_REVOKED_CLOSE_CODE = 4404;

/**
 * Closes this instance's sockets on the project whose user can no longer
 * see it. `unreadable` says what a failed lookup means: an access change
 * fails closed (the client reconnects through the normal access check), the
 * periodic re-check keeps the socket for its next round.
 */
async function closeConnectionsWithoutAccess(
  projectId: string,
  unreadable: "close" | "keep",
) {
  const connections = projectConnections.get(projectId);
  if (!connections) return;
  const verdicts = new Map<string, Promise<boolean>>();
  for (const conn of [...connections]) {
    let verdict = verdicts.get(conn.userId);
    if (!verdict) {
      verdict = mayStayConnected(conn.userId, projectId).catch(
        () => unreadable === "keep",
      );
      verdicts.set(conn.userId, verdict);
    }
    if (await verdict) continue;
    connections.delete(conn);
    try {
      conn.ws.close(
        PROJECT_ACCESS_REVOKED_CLOSE_CODE,
        "Project access revoked",
      );
    } catch {
      // Already closed.
    }
  }
  if (connections.size === 0) {
    projectConnections.delete(projectId);
  }
}

async function recheckProjectConnections(
  projectId: string,
  message: ProjectBroadcastMessage,
) {
  await closeConnectionsWithoutAccess(projectId, "close");
  deliverToLocalConnections(projectId, message, undefined, true);
}

/**
 * Sent between instances on the user channel when someone's sessions or
 * keys ended. It never reaches a socket: each instance answers it by
 * re-reading the credentials of that person's connections.
 */
const CREDENTIAL_RECHECK = "CREDENTIAL_RECHECK";

type OpenConnection = {
  conn: ProjectConnection | UserConnection;
  forget: () => void;
};

/** This instance's project and user sockets: one person's, or everyone's. */
function openConnections(userId?: string): OpenConnection[] {
  const open: OpenConnection[] = [];
  for (const [id, connections] of userConnections) {
    if (userId && id !== userId) continue;
    for (const conn of connections) {
      open.push({ conn, forget: () => removeUserConnection(id, conn) });
    }
  }
  for (const [projectId, connections] of projectConnections) {
    for (const conn of connections) {
      if (userId && conn.userId !== userId) continue;
      open.push({ conn, forget: () => removeConnection(projectId, conn) });
    }
  }
  return open;
}

/**
 * Closes the sockets whose session or API key no longer holds. Nothing is
 * read when there is no socket to check. A failed lookup throws and closes
 * nothing: the periodic re-check reads again within a minute.
 */
async function closeEndedConnections(userId?: string) {
  const open = openConnections(userId);
  if (open.length === 0) return;
  const live = await liveCredentialCheck(
    open.flatMap(({ conn }) => conn.credential ?? []),
  );
  for (const { conn, forget } of open) {
    if (live(conn.credential)) continue;
    forget();
    try {
      conn.ws.close(CREDENTIAL_ENDED_CLOSE_CODE, CREDENTIAL_ENDED_REASON);
    } catch {
      // Already closed.
    }
  }
}

/**
 * Someone's sessions or keys ended on this instance: its own sockets are
 * checked now, and the other instances are told to check theirs (in memory
 * there are none; with Redis the message crosses the user channel).
 */
async function recheckCredentialsEverywhere(userId: string) {
  void adapter
    ?.publishToUser({
      userId,
      message: { type: CREDENTIAL_RECHECK },
      origin: INSTANCE_ID,
    })
    .catch((err) => {
      console.error("Failed to publish a credential re-check:", err);
    });
  await closeEndedConnections(userId);
}

subscribeToEvent<{ userId?: string }>(SESSIONS_ENDED_EVENT, async (data) => {
  if (data.userId) await recheckCredentialsEverywhere(data.userId);
});

// The backstop for whatever the events above miss (an expired session, a key
// revoked or a row removed outside this process, a lost Redis message):
// credentials are re-read every minute, two queries per round whatever the
// number of sockets, and project access every fifth round, as often as the
// page sockets do (COLLAB_LIMITS.revalidateMs).
export const CREDENTIAL_RECHECK_MS = 60_000;
export const ACCESS_RECHECK_ROUNDS = 5;

let recheckTimer: ReturnType<typeof setInterval> | null = null;
let recheckRound = 0;
let recheckRunning = false;

/** One round of the periodic re-check. Exported for tests. */
export async function recheckConnections() {
  if (recheckRunning) return;
  recheckRunning = true;
  try {
    recheckRound += 1;
    await closeEndedConnections();
    if (recheckRound % ACCESS_RECHECK_ROUNDS !== 0) return;
    for (const projectId of [...projectConnections.keys()]) {
      await closeConnectionsWithoutAccess(projectId, "keep");
    }
  } catch (err) {
    // The database was out of reach: nobody is dropped for that, and the
    // next round reads again.
    console.error("Could not re-check open WebSocket connections:", err);
  } finally {
    recheckRunning = false;
  }
}

export function startConnectionRechecks() {
  if (recheckTimer) return;
  recheckTimer = setInterval(
    () => void recheckConnections(),
    CREDENTIAL_RECHECK_MS,
  );
  recheckTimer.unref();
}

function stopConnectionRechecks() {
  if (recheckTimer) clearInterval(recheckTimer);
  recheckTimer = null;
  recheckRound = 0;
}

function deliverToLocalConnections(
  projectId: string,
  message: ProjectBroadcastMessage,
  excludeInitiatorId?: string,
  rechecked = false,
) {
  if (message.type === PROJECT_ACCESS_CHANGED && !rechecked) {
    void recheckProjectConnections(projectId, message);
    return;
  }
  const connections = projectConnections.get(projectId);
  if (!connections) return;

  const payload = JSON.stringify(message);
  for (const conn of connections) {
    if (excludeInitiatorId && conn.initiatorId === excludeInitiatorId) continue;
    try {
      conn.ws.send(payload);
    } catch {
      connections.delete(conn);
    }
  }
  if (connections.size === 0) {
    projectConnections.delete(projectId);
  }
}

export function addConnection(
  projectId: string,
  ws: WSContext,
  userId: string,
  initiatorId: string,
  credential?: SocketCredential,
) {
  if (!projectConnections.has(projectId)) {
    projectConnections.set(projectId, new Set());
  }
  const conn: ProjectConnection = { ws, userId, initiatorId, credential };
  projectConnections.get(projectId)?.add(conn);
  return conn;
}

export function removeConnection(projectId: string, conn: ProjectConnection) {
  const connections = projectConnections.get(projectId);
  if (connections) {
    connections.delete(conn);
    if (connections.size === 0) {
      projectConnections.delete(projectId);
    }
  }
}

export function broadcastToProject(
  projectId: string,
  message: ProjectBroadcastMessage,
  excludeInitiatorId?: string,
) {
  if (!adapter) {
    console.warn("broadcastToProject called before adapter initialization");
    return;
  }

  if (!projectBroadcastQueues.has(projectId)) {
    projectBroadcastQueues.set(projectId, new Map());
  }

  const messageKey = `${message.type}:${message.taskId ?? ""}:${message.sourceTaskId ?? ""}:${message.targetTaskId ?? ""}:${message.pageId ?? ""}:${message.whiteboardId ?? ""}`;
  projectBroadcastQueues
    .get(projectId)
    ?.set(messageKey, { message, excludeInitiatorId });

  if (projectBroadcastTimeouts.has(projectId)) {
    return;
  }

  const timeout = setTimeout(() => {
    projectBroadcastTimeouts.delete(projectId);
    const queue = projectBroadcastQueues.get(projectId);
    projectBroadcastQueues.delete(projectId);

    if (!queue || !adapter) return;

    // Publish each queued message through the adapter
    for (const { message: msg, excludeInitiatorId: exId } of queue.values()) {
      void adapter
        .publish({
          projectId,
          message: msg,
          excludeInitiatorId: exId,
        })
        .catch((err) => {
          console.error(
            `Failed to publish broadcast for project ${projectId}:`,
            err,
          );
        });
    }
  }, 100);

  projectBroadcastTimeouts.set(projectId, timeout);
}

type TaskEvent = {
  id: string | undefined;
  projectId: string;
  userId: string;
  initiatorId?: string;
  taskId: string;
  sourceTaskId: string | undefined;
  targetTaskId: string | undefined;
  /** Relation events: the other task's project, when it may differ. */
  targetProjectId?: string | null;
};

const taskUpdateEvents = [
  "task.created",
  "task.updated",
  "task.deleted",
  "task.restored",
  "task.purged",
  "task.status_changed",
  "task.archived",
  "task.unarchived",
  "task.priority_changed",
  "task.unassigned",
  "task.assignee_changed",
  "task.due_date_changed",
  "task.start_date_changed",
  "task.title_changed",
  "task.description_changed",
  "task.cycle_changed",
  "task.estimate_changed",
  "task.custom_field_changed",
  // Asset and location links (asset-register/): cards show them.
  "task.assets_changed",
  "task.recurrence_changed",
  "task.label_assigned",
  "task.label_unassigned",
  "task.label_created",
  "task.label_deleted",
  "task-relation.created",
  "task-relation.deleted",
  "task.link_created",
  "task.link_updated",
  "task.link_deleted",
  // An issue, branch or pull request resource changed (integration webhooks).
  "task.external_link_changed",
  "task.attachment_added",
  "task.attachment_removed",
  "task.attachment_model_changed",
  "task.coding_handoff_updated",
  "comment.created",
  "comment.deleted",
  "comment.updated",
];

subscribeToEvent<{
  taskId: string;
  userId: string;
  initiatorId?: string;
  type: string;
  content: string;
  fromProjectId: string;
  fromProjectName: string;
  toProjectId: string;
  toProjectName: string;
  oldStatus: string;
  newStatus: string;
}>("task.moved", async (data) => {
  const { fromProjectId, initiatorId, toProjectId, taskId } = data;

  broadcastToProject(
    toProjectId,
    { type: "TASK_MOVED", projectId: toProjectId, taskId },
    initiatorId,
  );
  broadcastToProject(
    fromProjectId,
    { type: "TASK_MOVED", projectId: fromProjectId, taskId },
    initiatorId,
  );
});

subscribeToEvent<{
  projectId: string;
  userId: string;
  initiatorId?: string;
}>("task-relation.refresh", async (data) => {
  const { projectId, initiatorId } = data;
  if (!projectId) return;

  broadcastToProject(
    projectId,
    {
      type: "TASK_RELATION_UPDATED",
      projectId,
      taskId: "",
      sourceTaskId: undefined,
      targetTaskId: undefined,
    },
    initiatorId,
  );
});

// Approval records (task-approval/): the task's approval panel and the
// board's badges refetch. Settings changes refetch the project's settings.
for (const eventName of [
  "task.approval_requested",
  "task.approval_decided",
  "task.approval_cancelled",
  "task.reopened",
]) {
  subscribeToEvent<{
    projectId?: string;
    taskId?: string;
    initiatorId?: string;
  }>(eventName, async ({ projectId, taskId, initiatorId }) => {
    if (!projectId || !taskId) return;
    broadcastToProject(
      projectId,
      { type: "TASK_APPROVALS_UPDATED", projectId, taskId },
      initiatorId,
    );
  });
}

subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
  "project.approval_settings_changed",
  async ({ projectId, initiatorId }) => {
    if (!projectId) return;
    broadcastToProject(
      projectId,
      { type: "APPROVAL_SETTINGS_UPDATED", projectId, taskId: "" },
      initiatorId,
    );
  },
);

// Column and project-setting events carry no taskId, so the generic task loop
// below skips them. Messages are refetch hints only, never entity data.
for (const eventName of [
  "column.created",
  "column.updated",
  "column.reordered",
  "column.deleted",
]) {
  subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type: "COLUMNS_UPDATED", projectId },
        initiatorId,
      );
    },
  );
}

// Cycle list, detail and progress hints. Membership changes also publish
// task.cycle_changed per task, which reaches clients as TASK_UPDATED.
for (const eventName of [
  "cycle.created",
  "cycle.updated",
  "cycle.archived",
  "cycle.unarchived",
  "cycle.deleted",
  "cycle.tasks_changed",
]) {
  subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type: "CYCLE_UPDATED", projectId },
        initiatorId,
      );
    },
  );
}

// Module list, detail, progress and task-map hints. The board payload holds
// no module data, so membership changes send no TASK_UPDATED.
for (const eventName of [
  "module.created",
  "module.updated",
  "module.deleted",
  "module.archived",
  "module.unarchived",
  "module.reordered",
  "module.links_changed",
  "module.tasks_changed",
]) {
  subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type: "MODULE_UPDATED", projectId },
        initiatorId,
      );
    },
  );
}

// Estimate system hints. A remap of many tasks sends one project-level
// ESTIMATE_TASKS_REMAPPED instead of one TASK_UPDATED per task.
for (const [eventName, type] of [
  ["estimate.created", "ESTIMATE_UPDATED"],
  ["estimate.updated", "ESTIMATE_UPDATED"],
  ["estimate.deleted", "ESTIMATE_UPDATED"],
  ["estimate.activated", "ESTIMATE_UPDATED"],
  ["estimate.tasks_remapped", "ESTIMATE_TASKS_REMAPPED"],
] as const) {
  subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type, projectId, taskId: "" },
        initiatorId,
      );
    },
  );
}

// Project view list and detail hints. Workspace views have no channel: their
// pages refetch on focus. Hints carry no view data, so private names never
// travel over the socket.
for (const eventName of ["view.created", "view.updated", "view.deleted"]) {
  subscribeToEvent<{ projectId?: string | null; initiatorId?: string }>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type: "VIEWS_UPDATED", projectId, taskId: "" },
        initiatorId,
      );
    },
  );
}

// A field was added, edited or removed: its lists, values and the task lists
// that group or sort by it refresh (renaming an option rewrites task values).
for (const eventName of [
  "custom_field.created",
  "custom_field.updated",
  "custom_field.deleted",
  "custom_field.reordered",
]) {
  subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type: "CUSTOM_FIELDS_UPDATED", projectId, taskId: "" },
        initiatorId,
      );
    },
  );
}

// One hint for a bulk edit, instead of one message per task.
subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
  "custom_field.values_changed",
  async ({ projectId, initiatorId }) => {
    if (!projectId) return;
    broadcastToProject(
      projectId,
      { type: "TASKS_CHANGED", projectId },
      initiatorId,
    );
  },
);

for (const eventName of ["project.features_updated", "project.updated"]) {
  subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type: "PROJECT_UPDATED", projectId },
        initiatorId,
      );
    },
  );
}

// Project status updates (project-update/): one hint for any change to the
// project's updates, comments or reactions; clients refetch the timeline.
for (const eventName of [
  "project_update.created",
  "project_update.updated",
  "project_update.deleted",
  "project_update.comment_created",
  "project_update.comment_deleted",
  "project_update.reaction_changed",
]) {
  subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type: "PROJECT_UPDATES_CHANGED", projectId },
        initiatorId,
      );
    },
  );
}

// Inspections (inspection/): one hint for any change to a project's
// checklists or runs; clients refetch. A follow-up opened in another
// project reaches that board through its own task.created hint.
for (const eventName of [
  "inspection.changed",
  "inspection.checklists_changed",
  "inspection.follow_up_created",
]) {
  subscribeToEvent<{
    projectId?: string;
    taskId?: string;
    initiatorId?: string;
  }>(eventName, async ({ projectId, taskId, initiatorId }) => {
    if (!projectId) return;
    broadcastToProject(
      projectId,
      { type: "INSPECTIONS_CHANGED", projectId, taskId: taskId ?? "" },
      initiatorId,
    );
  });
}

// Page hints (B5). They carry ids only, so private titles never travel over
// the project socket. Content lives on the page socket, not here.
type PageHintEvent = {
  pageId?: string;
  projectId?: string | null;
  initiatorId?: string;
};

function sendPageUpdated({ pageId, projectId, initiatorId }: PageHintEvent) {
  if (!pageId || !projectId) return;
  broadcastToProject(
    projectId,
    { type: "PAGE_UPDATED", projectId, pageId },
    initiatorId,
  );
}

for (const eventName of [
  "page.created",
  "page.updated",
  "page.locked",
  "page.unlocked",
  "page.version_restored",
  // The page got its canvas board (page-canvas/): its viewers refetch it.
  "page.canvas_linked",
]) {
  subscribeToEvent<PageHintEvent>(eventName, async (data) =>
    sendPageUpdated(data),
  );
}

// Comment threads on pages and boards (C3): COMMENT_THREADS_CHANGED with the
// page or board id only; open comment panels and highlights refetch.
const COMMENT_THREAD_ACTIONS = [
  "comment_created",
  "comment_updated",
  "comment_deleted",
  "comment_thread_resolved",
  "comment_thread_reopened",
  "comment_thread_deleted",
  "comment_reaction_changed",
];
for (const target of ["page", "whiteboard"] as const) {
  for (const action of COMMENT_THREAD_ACTIONS) {
    subscribeToEvent<{
      pageId?: string;
      whiteboardId?: string;
      projectId?: string | null;
      initiatorId?: string;
    }>(`${target}.${action}`, async (data) => {
      const id = target === "page" ? data.pageId : data.whiteboardId;
      if (!id || !data.projectId) return;
      if (target === "whiteboard" && (await isPrivatePageCanvas(id))) return;
      broadcastToProject(
        data.projectId,
        {
          type: "COMMENT_THREADS_CHANGED",
          projectId: data.projectId,
          ...(target === "page" ? { pageId: id } : { whiteboardId: id }),
        },
        data.initiatorId,
      );
    });
  }
}

// Content saves arrive every few seconds while people type: at most one
// hint per page per minute (a leading send and one trailing send).
const pageContentHints = new HintThrottle<PageHintEvent>(
  60_000,
  sendPageUpdated,
);
subscribeToEvent<PageHintEvent>("page.content_updated", async (data) => {
  if (data.pageId) pageContentHints.push(data.pageId, data);
});

// Boards' page cards show a page's text. This narrow hint refreshes only
// views of that page's content, so it can go out far more often than
// PAGE_UPDATED: at most once per page every few seconds.
export const LIVE_CONTENT_HINT_MS = 3000;

const pageLiveContentHints = new HintThrottle<PageHintEvent>(
  LIVE_CONTENT_HINT_MS,
  ({ pageId, projectId, initiatorId }) => {
    if (!pageId || !projectId) return;
    broadcastToProject(
      projectId,
      { type: "PAGE_CONTENT_UPDATED", projectId, pageId },
      initiatorId,
    );
  },
);
subscribeToEvent<PageHintEvent>("page.content_updated", async (data) => {
  if (data.pageId) pageLiveContentHints.push(data.pageId, data);
});

for (const eventName of [
  "page.reordered",
  "page.archived",
  "page.unarchived",
  "page.access_changed",
  "page.restored",
  "page.purged",
]) {
  subscribeToEvent<PageHintEvent>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type: "PAGES_UPDATED", projectId },
        initiatorId,
      );
    },
  );
}

subscribeToEvent<{
  fromProjectId?: string;
  toProjectId?: string;
  initiatorId?: string;
}>("page.moved", async ({ fromProjectId, toProjectId, initiatorId }) => {
  for (const projectId of [fromProjectId, toProjectId]) {
    if (!projectId) continue;
    broadcastToProject(
      projectId,
      { type: "PAGES_UPDATED", projectId },
      initiatorId,
    );
  }
});

subscribeToEvent<PageHintEvent>(
  "page.deleted",
  async ({ pageId, projectId, initiatorId }) => {
    if (!pageId || !projectId) return;
    broadcastToProject(
      projectId,
      { type: "PAGE_DELETED", projectId, pageId },
      initiatorId,
    );
  },
);

// Whiteboard list hints: ids only, so a client refetches what it may see.
// Content saves arrive every few seconds while people draw: at most one
// hint per board per minute (a leading send and one trailing send).
type WhiteboardHintEvent = {
  whiteboardId?: string;
  projectId?: string;
  initiatorId?: string;
};

/**
 * A private page's canvas (page-canvas/) is as hidden as the page, so its
 * id never goes out to the whole project: its hints are skipped. Its owner
 * edits it live through the board socket and learns of a new canvas from
 * the page's own hint (page.canvas_linked).
 */
async function isPrivatePageCanvas(whiteboardId: string) {
  try {
    const [row] = await db
      .select({ id: pageTable.id })
      .from(pageTable)
      .where(
        and(
          eq(pageTable.canvasWhiteboardId, whiteboardId),
          eq(pageTable.access, "private"),
        ),
      )
      .limit(1);
    return Boolean(row);
  } catch (error) {
    // Fail closed: a missed hint only delays a refresh.
    console.error("Failed to check a board's page:", error);
    return true;
  }
}

async function broadcastBoardHint(
  message: { type: string; projectId: string; whiteboardId: string },
  initiatorId: string | undefined,
) {
  if (await isPrivatePageCanvas(message.whiteboardId)) return;
  broadcastToProject(message.projectId, message, initiatorId);
}

function sendWhiteboardChanged({
  whiteboardId,
  projectId,
  initiatorId,
}: WhiteboardHintEvent) {
  if (!whiteboardId || !projectId) return;
  void broadcastBoardHint(
    { type: "whiteboard.changed", projectId, whiteboardId },
    initiatorId,
  );
}

for (const eventName of [
  "whiteboard.created",
  "whiteboard.updated",
  "whiteboard.deleted",
  "whiteboard.restored",
  "whiteboard.purged",
]) {
  subscribeToEvent<WhiteboardHintEvent>(eventName, async (data) =>
    sendWhiteboardChanged(data),
  );
}

const whiteboardContentHints = new HintThrottle<WhiteboardHintEvent>(
  60_000,
  sendWhiteboardChanged,
);
subscribeToEvent<WhiteboardHintEvent>(
  "whiteboard.content_saved",
  async (data) => {
    if (data.whiteboardId) {
      whiteboardContentHints.push(data.whiteboardId, data);
    }
  },
);

// Boards embedded in pages draw a preview of the board's content: like
// PAGE_CONTENT_UPDATED, a narrow and faster hint for those views only.
const whiteboardLiveContentHints = new HintThrottle<WhiteboardHintEvent>(
  LIVE_CONTENT_HINT_MS,
  ({ whiteboardId, projectId, initiatorId }) => {
    if (!whiteboardId || !projectId) return;
    void broadcastBoardHint(
      { type: "WHITEBOARD_CONTENT_UPDATED", projectId, whiteboardId },
      initiatorId,
    );
  },
);
subscribeToEvent<WhiteboardHintEvent>(
  "whiteboard.content_saved",
  async (data) => {
    if (data.whiteboardId) {
      whiteboardLiveContentHints.push(data.whiteboardId, data);
    }
  },
);

// A board's version history changed (a version saved, restored, deleted or
// taken automatically): only open history panels refetch.
subscribeToEvent<WhiteboardHintEvent>(
  "whiteboard.versions_changed",
  async ({ whiteboardId, projectId, initiatorId }) => {
    if (!whiteboardId || !projectId) return;
    await broadcastBoardHint(
      { type: "whiteboard.versions_changed", projectId, whiteboardId },
      initiatorId,
    );
  },
);

// Scheduled automation settings, task templates, the project's archive
// state (B11) and its trash state (C7).
for (const eventName of [
  "project.automations_updated",
  "project.task_templates_updated",
  "project.archived",
  "project.unarchived",
  "project.deleted",
  "project.restored",
]) {
  subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
    eventName,
    async ({ projectId, initiatorId }) => {
      if (!projectId) return;
      broadcastToProject(
        projectId,
        { type: "PROJECT_UPDATED", projectId },
        initiatorId,
      );
    },
  );
}

// Project access changed (PLAN 5.1): sockets that lost access are closed
// (see recheckProjectConnections). The affected people get a user-channel
// hint so their project lists, favourites and views refresh: the member for
// a membership change, every workspace member for a visibility switch.
subscribeToEvent<{
  projectId?: string;
  workspaceId?: string;
  action?: string;
  memberUserId?: string;
}>("project.access_changed", async (data) => {
  const { projectId, workspaceId, action, memberUserId } = data;
  if (!projectId || !workspaceId) return;
  broadcastToProject(projectId, { type: PROJECT_ACCESS_CHANGED, projectId });
  const hint = { type: PROJECT_ACCESS_CHANGED, workspaceId, projectId };
  if (action !== "visibility") {
    if (memberUserId) broadcastToUser(memberUserId, hint);
    return;
  }
  const members = await db
    .select({
      userId: workspaceUserTable.userId,
      role: workspaceUserTable.role,
    })
    .from(workspaceUserTable)
    .where(eq(workspaceUserTable.workspaceId, workspaceId));
  for (const { userId, role } of members) {
    // A guest's projects don't depend on this switch, and the hint names a
    // project they may not know about.
    if (!isGuestRole(role)) broadcastToUser(userId, hint);
  }
});

// One hint per project and rule when the automation job archives or closes
// many tasks at once, instead of one message per task. No initiator.
subscribeToEvent<{ projectId?: string }>(
  "task.automation_applied",
  async ({ projectId }) => {
    if (!projectId) return;
    broadcastToProject(projectId, { type: "TASKS_CHANGED", projectId });
  },
);

// Drafts are private: the hint, with no content, goes to the owner only.
subscribeToEvent<{ userId?: string; workspaceId?: string }>(
  "task_draft.changed",
  async ({ userId, workspaceId }) => {
    if (userId && workspaceId) {
      broadcastToUser(userId, { type: "DRAFTS_UPDATED", workspaceId });
    }
  },
);

// The user channel does not exclude the initiator; a refetch there is
// harmless and keeps the user's other tabs current.
subscribeToEvent<{ userId?: string; workspaceId?: string }>(
  "favorite.changed",
  async ({ userId, workspaceId }) => {
    if (userId && workspaceId) {
      broadcastToUser(userId, { type: "FAVORITES_UPDATED", workspaceId });
    }
  },
);

// Personal Home data: hints with no content. originWindowId names the tab
// that made the change, so it can skip its own echo while typing.
for (const [eventName, type] of [
  ["sticky.changed", "STICKIES_UPDATED"],
  ["quick_link.changed", "QUICK_LINKS_UPDATED"],
  ["home_preferences.changed", "HOME_PREFERENCES_UPDATED"],
] as const) {
  subscribeToEvent<{
    userId?: string;
    workspaceId?: string;
    initiatorId?: string;
  }>(eventName, async ({ userId, workspaceId, initiatorId }) => {
    if (!userId || !workspaceId) return;
    broadcastToUser(userId, {
      type,
      workspaceId,
      originWindowId: originWindowId(userId, initiatorId),
    });
  });
}

// The type and flags (no content) let the recipient's tabs choose a sound;
// the id lets Margaya Desktop fetch the alert's text
// (GET /api/notification/{id}/desktop). `quiet` keeps the tabs silent in
// quiet hours and focus mode. When quiet time holds the desktop channel the
// id stays out, so every Margaya Desktop version only refreshes its badge.
subscribeToEvent<NotificationCreatedEvent>(
  "notification.created",
  async (data) => {
    if (data.userId) {
      broadcastToUser(data.userId, {
        type: "NOTIFICATION_CREATED",
        notificationId: data.desktopHeld ? null : (data.notificationId ?? null),
        notificationType: data.notificationType ?? null,
        reply: data.reply === true,
        needsInput: data.needsInput === true,
        quiet: data.quiet === true,
      });
    }
  },
);

// Quiet time ended and held notifications went out: a count (no content)
// for Margaya Desktop's one summary alert.
subscribeToEvent<{ userId?: string; count?: number }>(
  "notification.deliveries_released",
  async ({ userId, count }) => {
    if (userId && typeof count === "number" && count > 0) {
      broadcastToUser(userId, { type: "NOTIFICATIONS_RELEASED", count });
    }
  },
);

// My preferences changed (focus mode, quiet hours, theme...): my other tabs
// and devices refetch them. The tab that saved skips its own echo.
subscribeToEvent<{ userId?: string; initiatorId?: string }>(
  "user.preferences_changed",
  async ({ userId, initiatorId }) => {
    if (userId) {
      broadcastToUser(userId, {
        type: "PREFERENCES_UPDATED",
        originWindowId: originWindowId(userId, initiatorId),
      });
    }
  },
);

// Inbox state changed (read, archive, snooze, bulk, resurfacing, cleanup):
// a refetch hint for the user's other tabs.
subscribeToEvent<{ userId?: string; workspaceId?: string | null }>(
  "notification.updated",
  async ({ userId, workspaceId }) => {
    if (userId) {
      broadcastToUser(userId, {
        type: "NOTIFICATIONS_UPDATED",
        workspaceId: workspaceId ?? null,
      });
    }
  },
);

subscribeToEvent<{ userId?: string; taskId?: string }>(
  "task.subscription_changed",
  async ({ userId, taskId }) => {
    if (userId && taskId) {
      broadcastToUser(userId, { type: "SUBSCRIPTION_UPDATED", taskId });
    }
  },
);

// Reaction hints carry no names or emoji; clients refetch the task's
// reactions.
for (const eventName of ["reaction.added", "reaction.removed"]) {
  subscribeToEvent<{
    projectId?: string;
    taskId?: string;
    initiatorId?: string;
  }>(eventName, async ({ projectId, taskId, initiatorId }) => {
    if (!projectId || !taskId) return;
    broadcastToProject(
      projectId,
      { type: "REACTIONS_UPDATED", projectId, taskId },
      initiatorId,
    );
  });
}

for (const eventName of taskUpdateEvents) {
  subscribeToEvent<TaskEvent>(eventName, async (data) => {
    const { projectId, initiatorId } = data;
    const taskId = data.taskId;

    if (!projectId || !taskId) return;
    let type: string;
    switch (eventName) {
      case "task.created":
        type = "TASK_CREATED";
        break;
      case "task.deleted":
        type = "TASK_DELETED";
        break;
      // Trash (C7): a restored task reappears; a purge only changes the
      // project's trash list.
      case "task.restored":
        type = "TASK_RESTORED";
        break;
      case "task.purged":
        type = "TASK_PURGED";
        break;
      case "task-relation.created":
      case "task-relation.deleted":
        type = "TASK_RELATION_UPDATED";
        break;
      // Links and attachments are not in the board payload, so these never
      // ask for a board refetch.
      case "task.link_created":
      case "task.link_updated":
      case "task.link_deleted":
      case "task.external_link_changed":
        type = "TASK_LINKS_UPDATED";
        break;
      case "task.attachment_added":
      case "task.attachment_removed":
      case "task.attachment_model_changed":
        type = "TASK_ATTACHMENTS_UPDATED";
        break;
      // A coding-agent handoff moved (issue sent, pull request opened,
      // ready, merged or closed): only the task panel refetches.
      case "task.coding_handoff_updated":
        type = "CODING_HANDOFF_UPDATED";
        break;
      case "task.label_assigned":
      case "task.label_unassigned":
      case "task.label_created":
      case "task.label_deleted":
        type = "TASK_LABEL_UPDATED";
        break;
      case "comment.created":
      case "comment.deleted":
      case "comment.updated":
        type = "COMMENT_UPDATED";
        break;
      default:
        type = "TASK_UPDATED";
    }

    if (eventName === "task.label_deleted") {
      // Cascade deletion waits for this adapter operation rather than growing
      // the ordinary 100ms broadcast queue behind a slow Redis connection.
      await adapter?.publish({
        projectId,
        message: { type, projectId, taskId },
        excludeInitiatorId: initiatorId,
      });
      return;
    }

    // A project's sockets can include people who can't see another project, so
    // a relation names both tasks only when both are known to be in this one.
    const { targetProjectId, targetTaskId } = data;
    const isRelation = type === "TASK_RELATION_UPDATED";
    const nameable = (id: string | undefined) =>
      !isRelation || targetProjectId === projectId || id === taskId
        ? id
        : undefined;
    broadcastToProject(
      projectId,
      {
        type,
        projectId,
        taskId: taskId,
        sourceTaskId: nameable(data.sourceTaskId),
        targetTaskId: nameable(targetTaskId),
      },
      initiatorId,
    );

    // A relation across projects also refreshes the other task's project.
    if (
      isRelation &&
      targetProjectId &&
      targetTaskId &&
      targetProjectId !== projectId
    ) {
      broadcastToProject(
        targetProjectId,
        {
          type,
          projectId: targetProjectId,
          taskId: targetTaskId,
          targetTaskId,
        },
        initiatorId,
      );
    }
  });
}

type ParentRef = { id?: string; projectId?: string | null } | null;

// A parent change refreshes the child's relations (and so both parents'
// sub-task lists) in the child's project, and in a legacy old parent's
// project when that differs. Each project's message names only its own tasks.
subscribeToEvent<{
  taskId?: string;
  projectId?: string;
  initiatorId?: string;
  oldParent?: ParentRef;
  newParent?: ParentRef;
}>("task.parent_changed", async (data) => {
  const { taskId, projectId, initiatorId, oldParent, newParent } = data;
  if (!taskId || !projectId) return;
  const parentHere = (parent: ParentRef | undefined) =>
    parent?.projectId === projectId ? parent.id : undefined;
  broadcastToProject(
    projectId,
    {
      type: "TASK_RELATION_UPDATED",
      projectId,
      taskId,
      sourceTaskId: parentHere(newParent) ?? parentHere(oldParent),
      targetTaskId: taskId,
    },
    initiatorId,
  );
  if (
    oldParent?.id &&
    oldParent.projectId &&
    oldParent.projectId !== projectId
  ) {
    broadcastToProject(
      oldParent.projectId,
      {
        type: "TASK_RELATION_UPDATED",
        projectId: oldParent.projectId,
        taskId: oldParent.id,
        sourceTaskId: oldParent.id,
      },
      initiatorId,
    );
  }
});

// A task's custom field value also shows on board cards and backlog rows,
// which read the project's values in one query. This follows the task's
// TASK_UPDATED (registered last, so it is queued after it). It names no task,
// so quick edits to several tasks share one project-level hint.
subscribeToEvent<{ projectId?: string; initiatorId?: string }>(
  "task.custom_field_changed",
  async ({ projectId, initiatorId }) => {
    if (!projectId) return;
    broadcastToProject(
      projectId,
      { type: "CUSTOM_FIELD_VALUES_UPDATED", projectId },
      initiatorId,
    );
  },
);
