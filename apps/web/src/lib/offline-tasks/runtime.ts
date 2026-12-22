import {
  onlineManager,
  type Query,
  type QueryClient,
} from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import getColumns from "@/fetchers/column/get-columns";
import getCustomFieldsByProject from "@/fetchers/custom-field/get-custom-fields-by-project";
import { listChecklists } from "@/fetchers/inspection/inspection";
import getLabelsByWorkspace from "@/fetchers/label/get-label-by-workspace";
import getProjects from "@/fetchers/project/get-projects";
import getTasks from "@/fetchers/task/get-tasks";
import getActiveWorkspaceUsers from "@/fetchers/workspace-user/get-active-workspace-users";
import { HttpError } from "@/lib/http-error";
import { sendOutboxItem } from "./executors";
import {
  classifyFailure,
  createOutbox,
  isLocalRef,
  type NewOutboxItem,
  type Outbox,
  OutboxStoppedError,
  refsIn,
} from "./outbox";
import {
  boardTask,
  createSnapshotIndex,
  keptProjects,
  learnFrom,
  ownerOf,
  SNAPSHOT_LIMITS,
  type SnapshotIndex,
  sizeOf,
  snapshotsToEvict,
} from "./snapshots";
import {
  createIndexedDbStore,
  type KeptProject,
  keptProjectKey,
  type OfflineTaskStore,
  type OutboxItem,
  type QuerySnapshot,
  snapshotKey,
} from "./store";

// Offline task work for the signed-in person, wired to the app's query
// cache:
//
// - Kept projects ("Keep available offline", plus the few most recently
//   opened once any project is kept) store their board, columns, labels,
//   custom fields, people, tasks, comments and inspection checklists and
//   runs as the app loads them, and show them again when the server cannot
//   be reached.
// - Changes made meanwhile go to the outbox (outbox.ts) and replay when the
//   connection is back.
// - Everything is the signed-in person's own and is wiped on sign-out, on
//   account deletion, when another person signs in on this browser, and on
//   shared devices (whose sessions get no offline storage at all: the next
//   person on the tablet must never see or send the last one's work).

const OWNER_KEY = "margaya:offline-tasks-owner";
const SAVE_DELAY_MS = 1_500;
/** Retries while the browser claims a connection the server can't use. */
const UNREACHABLE_RETRY_MS = 30_000;
/** A kept project's data is fetched again when older than this. */
const PREFETCH_AFTER_MS = 10 * 60_000;
/** Photos waiting on the device; more are refused, never dropped. */
export const MAX_QUEUED_PHOTO_BYTES = 150 * 1024 * 1024;

export type OfflineTasksState = {
  /** Offline capture works for this session. */
  enabled: boolean;
  userId: string | null;
  /** The browser has a connection and the server answered last time. */
  online: boolean;
  items: readonly OutboxItem[];
  kept: readonly KeptProject[];
  /** The session ended: changes wait until the person signs in again. */
  needsSignIn: boolean;
};

const INITIAL: OfflineTasksState = {
  enabled: false,
  userId: null,
  online: true,
  items: [],
  kept: [],
  needsSignIn: false,
};

let state: OfflineTasksState = INITIAL;
const listeners = new Set<() => void>();

function setState(patch: Partial<OfflineTasksState>) {
  state = { ...state, ...patch };
  for (const listener of [...listeners]) listener();
}

export function getOfflineTasksState() {
  return state;
}

export function subscribeOfflineTasks(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOfflineTasks(): OfflineTasksState {
  return useSyncExternalStore(
    subscribeOfflineTasks,
    getOfflineTasksState,
    () => INITIAL,
  );
}

// ---------------------------------------------------------------------------
// Storage

let sharedStore: OfflineTaskStore | null | undefined;

export function getOfflineTaskStore(): OfflineTaskStore | null {
  if (sharedStore === undefined) {
    sharedStore =
      typeof indexedDB === "undefined" ? null : createIndexedDbStore(indexedDB);
  }
  return sharedStore;
}

/** Tests: an in-memory store, or undefined to go back to IndexedDB. */
export function setOfflineTaskStoreForTests(store: OfflineTaskStore | null) {
  sharedStore = store;
}

function readOwner(): string | null {
  try {
    return window.localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

/** True when the owner was stored and can be read back. */
function writeOwner(userId: string | null) {
  try {
    if (userId) window.localStorage.setItem(OWNER_KEY, userId);
    else window.localStorage.removeItem(OWNER_KEY);
    return window.localStorage.getItem(OWNER_KEY) === userId;
  } catch {
    // Private mode: the store is wiped on every switch anyway.
    return false;
  }
}

// ---------------------------------------------------------------------------
// Session

type Session = {
  userId: string;
  /** The owner key could be stored, so other tabs' switches are visible. */
  ownerTracked: boolean;
  store: OfflineTaskStore;
  outbox: Outbox;
  queryClient: QueryClient;
  index: SnapshotIndex;
  snapshots: Map<string, QuerySnapshot>;
  pendingSaves: Map<string, QuerySnapshot>;
  saveTimer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  cleanup: Array<() => void>;
};

let session: Session | null = null;
// Bumped by every start and wipe: work begun for an earlier one stops.
let epoch = 0;

function isCurrent(own: number) {
  return own === epoch;
}

function isNetworkFailure(error: unknown) {
  return classifyFailure(error).type === "offline";
}

/**
 * Starts offline task work for the signed-in person. A shared device's
 * session gets none, and whatever an earlier session left is wiped.
 */
export async function startOfflineTasks({
  userId,
  queryClient,
  sharedDevice,
}: {
  userId: string;
  queryClient: QueryClient;
  sharedDevice: boolean;
}) {
  if (sharedDevice) {
    await clearOfflineTasks();
    return;
  }
  if (session?.userId === userId && session.queryClient === queryClient) {
    return;
  }
  stopOfflineTasks();
  const store = getOfflineTaskStore();
  if (!store) return;
  const own = ++epoch;

  // Another person signed in on this browser: nothing of theirs may stay,
  // and their queued changes must never be sent with this session.
  const owner = readOwner();
  if (owner && owner !== userId) {
    try {
      await store.clear();
    } catch {
      return;
    }
  }
  if (!isCurrent(own)) return;
  const ownerTracked = writeOwner(userId);

  const outbox: Outbox = createOutbox({
    store,
    userId,
    send: sendOutboxItem,
    isOwner: () => !ownerTracked || readOwner() === userId,
    onOwnerChanged: () => {
      if (session?.outbox === outbox) stopOfflineTasks();
    },
    onSynced: (item, data) => afterSynced(item, data),
    onRejected: (item) => afterRejected(item),
  });
  const current: Session = {
    userId,
    ownerTracked,
    store,
    outbox,
    queryClient,
    index: createSnapshotIndex(),
    snapshots: new Map(),
    pendingSaves: new Map(),
    saveTimer: null,
    retryTimer: null,
    cleanup: [],
  };

  try {
    const [, kept, snapshots] = await Promise.all([
      outbox.load(),
      store.listKept(),
      store.listSnapshots(),
    ]);
    if (!isCurrent(own)) {
      outbox.dispose();
      return;
    }
    const mine = kept.filter((project) => project.userId === userId);
    for (const project of keptProjects(mine)) {
      current.index.kept.set(project.projectId, project);
    }
    for (const snapshot of snapshots) {
      if (snapshot.userId !== userId) continue;
      current.snapshots.set(snapshot.key, snapshot);
      learnFrom(snapshot.queryKey, snapshot.data, current.index);
    }
    const others = kept
      .filter((project) => project.userId !== userId)
      .map((project) => project.key);
    if (others.length > 0) await store.removeKept(others);
  } catch (error) {
    console.warn("Offline task storage is unavailable:", error);
    outbox.dispose();
    return;
  }

  session = current;
  current.cleanup.push(
    outbox.subscribe(() =>
      setState({ items: outbox.items(), needsSignIn: outbox.needsSignIn() }),
    ),
  );
  attachQueryCache(current);
  attachConnection(current);
  attachOwnerWatch(current);
  setState({
    enabled: true,
    userId,
    online: onlineManager.isOnline(),
    items: outbox.items(),
    kept: [...current.index.kept.values()],
    needsSignIn: false,
  });
  void evictSnapshots(current);
  if (onlineManager.isOnline()) {
    void syncNow();
    void verifyKept(current).then(() => prefetchKept(current));
  } else {
    hydrateAll(current);
  }
}

/** Stops listening; what the device holds stays (the person stays signed in). */
export function stopOfflineTasks() {
  const current = session;
  session = null;
  if (!current) return;
  if (current.saveTimer) clearTimeout(current.saveTimer);
  if (current.retryTimer) clearTimeout(current.retryTimer);
  for (const stop of current.cleanup) stop();
  current.outbox.dispose();
  setState(INITIAL);
}

/**
 * Sign-out, account deletion, another person signing in, a shared device
 * locking: every queued change, photo and stored copy goes.
 */
export async function clearOfflineTasks(store = getOfflineTaskStore()) {
  epoch += 1;
  stopOfflineTasks();
  writeOwner(null);
  if (!store) return;
  try {
    await store.clear();
  } catch {
    // No storage to clear.
  }
}

/**
 * Sign-out: gives queued changes a few seconds to reach the server while
 * the session still works. Whatever is left is then wiped with the rest.
 */
export async function syncBeforeSignOut(timeoutMs = 5_000) {
  if (!session || unsyncedCount() === 0) return;
  await Promise.race([
    syncNow().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

/** Changes that would be lost by signing out now. */
export function unsyncedCount() {
  return state.items.filter((item) => item.state !== "synced").length;
}

// ---------------------------------------------------------------------------
// Owner

/**
 * This tab's person still owns the browser's offline storage. When another
 * tab signed them out (wiping it) or someone else in, this tab stops: its
 * in-memory changes must never be sent with the other person's cookie nor
 * written back into the wiped storage.
 */
function ownsDevice(current: Session) {
  if (!current.ownerTracked || readOwner() === current.userId) return true;
  if (session === current) stopOfflineTasks();
  return false;
}

function attachOwnerWatch(current: Session) {
  if (!current.ownerTracked) return;
  // Fired by other tabs only; a null key means storage was cleared.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== OWNER_KEY) return;
    ownsDevice(current);
  };
  window.addEventListener("storage", onStorage);
  current.cleanup.push(() => window.removeEventListener("storage", onStorage));
}

// ---------------------------------------------------------------------------
// Connection and replay

function attachConnection(current: Session) {
  const onOnline = (online: boolean) => {
    setState({ online });
    if (online) void syncNow();
    else hydrateAll(current);
  };
  current.cleanup.push(onlineManager.subscribe(onOnline));
  const onVisible = () => {
    if (document.visibilityState === "visible" && onlineManager.isOnline()) {
      void syncNow();
    }
  };
  document.addEventListener("visibilitychange", onVisible);
  current.cleanup.push(() =>
    document.removeEventListener("visibilitychange", onVisible),
  );
}

/** Replays the outbox now; resolves when it has done what it can. */
export async function syncNow() {
  const current = session;
  if (!current || !ownsDevice(current)) return;
  if (current.retryTimer) clearTimeout(current.retryTimer);
  current.retryTimer = null;
  const outcome = await current.outbox.retryAll();
  if (session !== current) return;
  if (outcome === "offline") {
    // The browser says online, but the server can't be reached (a dead zone
    // on Wi-Fi): no online event will come, so try again later.
    setState({ online: false });
    current.retryTimer = setTimeout(() => void syncNow(), UNREACHABLE_RETRY_MS);
  } else {
    setState({ online: onlineManager.isOnline() });
  }
}

export async function retryChange(id: string) {
  await session?.outbox.retry(id);
}

export async function discardChange(id: string) {
  return (await session?.outbox.discard(id)) ?? [];
}

export function dependentsOfChange(id: string) {
  return session?.outbox.dependentsOf(id) ?? [];
}

export function blockerOfChange(item: OutboxItem) {
  return session?.outbox.blockedBy(item) ?? null;
}

function serverId(id: string | null): string | null {
  if (!id) return null;
  if (!isLocalRef(id)) return id;
  return session?.outbox.serverIdOf(id.slice("outbox:".length)) ?? null;
}

function afterSynced(item: OutboxItem, data: unknown) {
  const current = session;
  if (!current) return;
  const client = current.queryClient;
  const taskId =
    item.kind === "task.create"
      ? ((data as { id?: string } | null)?.id ?? null)
      : serverId(item.taskId);
  if (item.projectId) {
    void client.invalidateQueries({ queryKey: ["tasks", item.projectId] });
  }
  if (taskId) {
    void client.invalidateQueries({ queryKey: ["task", taskId] });
    void client.invalidateQueries({ queryKey: ["activities", taskId] });
  }
  if (item.kind === "attachment.upload" && taskId) {
    void client.invalidateQueries({ queryKey: ["task-attachments", taskId] });
  }
  if (item.kind.startsWith("inspection.")) {
    void client.invalidateQueries({ queryKey: ["inspections"] });
  }
  if (item.kind.startsWith("floor.") || item.kind.startsWith("instruction.")) {
    void client.invalidateQueries({
      queryKey: ["production", item.workspaceId],
    });
  }
  if (item.kind.startsWith("stock.")) {
    for (const area of ["inventory", "production", "lots", "purchasing"]) {
      void client.invalidateQueries({ queryKey: [area, item.workspaceId] });
    }
  }
  if (item.kind === "task.create" && item.payload.parentId) {
    void client.invalidateQueries({ queryKey: ["task-relations"] });
  }
}

function afterRejected(item: OutboxItem) {
  // Maybe the project is gone or hidden from me now; then its copy goes too.
  // A 403/404 can also mean a deleted task or a gate on one task, so the
  // project list decides rather than the refusal itself.
  const current = session;
  if (
    !current ||
    !item.projectId ||
    !item.error ||
    (item.error.status !== 403 && item.error.status !== 404)
  ) {
    return;
  }
  const kept = current.index.kept.get(item.projectId);
  if (kept) void verifyKept(current, kept.workspaceId);
}

/**
 * Sends a change now when the server can be reached, else keeps it in the
 * outbox. `direct` makes the normal request; it gets the change's
 * idempotency key, so a create that may have reached the server before the
 * connection dropped is not created twice when the outbox sends it again.
 */
export async function sendOrQueue<T>({
  change,
  direct,
  blob,
}: {
  change: NewOutboxItem;
  direct: (idempotencyKey?: string) => Promise<T>;
  blob?: Blob;
}): Promise<{ queued: false; data: T } | { queued: true; item: OutboxItem }> {
  const current = session;
  if (!current || !ownsDevice(current)) {
    return { queued: false, data: await direct() };
  }
  const idempotencyKey = `outbox-${crypto.randomUUID()}`;
  // A change to something still waiting to sync goes after it.
  const behind =
    refsIn({ payload: change.payload, taskId: change.taskId }).size > 0 ||
    current.outbox.isSending(change);
  const reachable = onlineManager.isOnline() && state.online;
  if (reachable && !behind) {
    try {
      return { queued: false, data: await direct(idempotencyKey) };
    } catch (error) {
      if (!isNetworkFailure(error) || session !== current) throw error;
      setState({ online: false });
    }
  }
  if (blob) {
    const queued = await current.store.blobBytes();
    if (queued + blob.size > MAX_QUEUED_PHOTO_BYTES) {
      throw new OfflineStorageFullError();
    }
  }
  let item: OutboxItem;
  try {
    item = await current.outbox.enqueue({ ...change, idempotencyKey }, blob);
  } catch (error) {
    // Another person took over the browser meanwhile: never keep this.
    if (error instanceof OutboxStoppedError) {
      return { queued: false, data: await direct() };
    }
    throw error;
  }
  if (reachable && behind) void syncNow();
  else if (onlineManager.isOnline()) {
    if (current.retryTimer) clearTimeout(current.retryTimer);
    current.retryTimer = setTimeout(() => void syncNow(), UNREACHABLE_RETRY_MS);
  }
  return { queued: true, item };
}

export class OfflineStorageFullError extends Error {
  constructor() {
    super("Not enough room on this device for more queued photos");
    this.name = "OfflineStorageFullError";
  }
}

/** Offline capture is on and the next change would be queued. */
export function isCapturingOffline() {
  return Boolean(session) && (!onlineManager.isOnline() || !state.online);
}

// ---------------------------------------------------------------------------
// Kept projects

export function isProjectKept(projectId: string) {
  return state.kept.some(
    (project) => project.projectId === projectId && project.pinned,
  );
}

async function saveKept(current: Session, project: KeptProject) {
  if (!ownsDevice(current)) return;
  const all = [
    ...[...current.index.kept.values()].filter(
      (entry) => entry.projectId !== project.projectId,
    ),
    project,
  ];
  const kept = keptProjects(all);
  current.index.kept = new Map(kept.map((entry) => [entry.projectId, entry]));
  const dropped = all
    .filter((entry) => !current.index.kept.has(entry.projectId))
    .map((entry) => entry.key);
  if (current.index.kept.has(project.projectId)) {
    await current.store.putKept(project);
  }
  if (dropped.length > 0) await current.store.removeKept(dropped);
  setState({ kept });
  await evictSnapshots(current);
}

/** "Keep available offline" on (pinned) or off for a project. */
export async function setProjectKept(
  project: { projectId: string; workspaceId: string; name: string },
  pinned: boolean,
) {
  const current = session;
  if (!current) return;
  if (!pinned) {
    await forgetProject(project.projectId);
    return;
  }
  const entry: KeptProject = {
    key: keptProjectKey(current.userId, project.projectId),
    userId: current.userId,
    ...project,
    pinned: true,
    openedAt: Date.now(),
  };
  await saveKept(current, entry);
  // What is already on screen is stored at once; the rest is fetched.
  for (const query of current.queryClient.getQueryCache().getAll()) {
    if (query.state.status === "success") queueSave(current, query);
  }
  if (onlineManager.isOnline()) void prefetchProject(current, entry, true);
}

/**
 * A project was opened. Once a person keeps any project offline, their few
 * most recently opened projects are kept too; until then nothing is stored.
 */
export function noteProjectOpened(project: {
  projectId: string;
  workspaceId: string;
  name: string;
}) {
  const current = session;
  if (!current) return;
  const existing = current.index.kept.get(project.projectId);
  const anyPinned = [...current.index.kept.values()].some(
    (entry) => entry.pinned,
  );
  if (!existing && !anyPinned) return;
  void saveKept(current, {
    key: keptProjectKey(current.userId, project.projectId),
    userId: current.userId,
    ...project,
    pinned: existing?.pinned ?? false,
    openedAt: Date.now(),
  }).catch(() => undefined);
}

/** Drops a project's copy (turned off, access lost, project gone). */
export async function forgetProject(projectId: string) {
  const current = session;
  if (!current) return;
  const entry = current.index.kept.get(projectId);
  current.index.kept.delete(projectId);
  setState({ kept: [...current.index.kept.values()] });
  try {
    await current.store.removeKept([
      entry?.key ?? keptProjectKey(current.userId, projectId),
    ]);
  } catch {
    // Pruned on the next start.
  }
  await evictSnapshots(current);
}

/** Drops every kept project of a workspace I was removed from. */
async function forgetWorkspace(workspaceId: string) {
  const current = session;
  if (!current) return;
  for (const project of [...current.index.kept.values()]) {
    if (project.workspaceId === workspaceId) {
      await forgetProject(project.projectId);
    }
  }
}

async function prefetchProject(
  current: Session,
  project: KeptProject,
  force = false,
) {
  const board = current.snapshots.get(
    snapshotKey(current.userId, ["tasks", project.projectId]),
  );
  if (!force && board && Date.now() - board.savedAt < PREFETCH_AFTER_MS) {
    return;
  }
  const client = current.queryClient;
  const { projectId, workspaceId } = project;
  const staleTime = 60_000;
  await Promise.allSettled([
    client.prefetchQuery({
      queryKey: ["tasks", projectId],
      queryFn: () => getTasks(projectId),
      staleTime,
    }),
    client.prefetchQuery({
      queryKey: ["columns", projectId],
      queryFn: () => getColumns(projectId),
      staleTime,
    }),
    client.prefetchQuery({
      queryKey: ["custom-fields", projectId],
      queryFn: () => getCustomFieldsByProject({ projectId }),
      staleTime,
    }),
    client.prefetchQuery({
      queryKey: ["labels", workspaceId],
      queryFn: () => getLabelsByWorkspace({ workspaceId }),
      staleTime,
    }),
    client.prefetchQuery({
      queryKey: ["active-workspace-users", workspaceId],
      queryFn: () => getActiveWorkspaceUsers({ workspaceId }),
      staleTime,
    }),
    // Inspection routes answer 403 while the feature is off, so skip them
    // for a project the cache already knows has it off.
    inspectionsOff(client, workspaceId, projectId)
      ? Promise.resolve()
      : client.prefetchQuery({
          queryKey: ["inspections", "checklists", projectId, false],
          queryFn: () => listChecklists(projectId),
          staleTime,
        }),
  ]);
}

function inspectionsOff(
  client: QueryClient,
  workspaceId: string,
  projectId: string,
) {
  type Features = { id?: string; inspectionsEnabled?: boolean | null };
  const project =
    client.getQueryData<Features>(["projects", workspaceId, projectId]) ??
    client
      .getQueryData<Features[]>(["projects", workspaceId])
      ?.find?.((candidate) => candidate.id === projectId);
  return project?.inspectionsEnabled === false;
}

/**
 * Forgets kept projects I can no longer list (access lost, restricted,
 * deleted, removed from the workspace), all of a workspace or only one.
 * Recently opened projects are not refetched on start, so without this a
 * lost one would show offline until its copy ages out.
 */
async function verifyKept(current: Session, onlyWorkspaceId?: string) {
  const byWorkspace = new Map<string, KeptProject[]>();
  for (const project of current.index.kept.values()) {
    if (onlyWorkspaceId && project.workspaceId !== onlyWorkspaceId) continue;
    byWorkspace.set(project.workspaceId, [
      ...(byWorkspace.get(project.workspaceId) ?? []),
      project,
    ]);
  }
  for (const [workspaceId, projects] of byWorkspace) {
    if (session !== current || !onlineManager.isOnline()) return;
    let listed: Set<string>;
    try {
      const data = await getProjects({ workspaceId, includeArchived: "true" });
      if (!Array.isArray(data)) continue;
      listed = new Set(data.map((project) => project.id));
    } catch (error) {
      if (
        error instanceof HttpError &&
        (error.status === 403 || error.status === 404)
      ) {
        await forgetWorkspace(workspaceId);
      }
      // Offline, signed out or a server error: decide next time.
      continue;
    }
    if (session !== current) return;
    for (const project of projects) {
      if (!listed.has(project.projectId)) {
        await forgetProject(project.projectId);
      }
    }
  }
}

async function prefetchKept(current: Session) {
  for (const project of current.index.kept.values()) {
    if (session !== current || !onlineManager.isOnline()) return;
    if (project.pinned) await prefetchProject(current, project);
  }
}

// ---------------------------------------------------------------------------
// Query cache

function queueSave(current: Session, query: Query) {
  const data = query.state.data;
  if (data === undefined) return;
  learnFrom(query.queryKey, data, current.index);
  const owner = ownerOf(query.queryKey, data, current.index);
  if (!owner) return;
  const bytes = sizeOf(data);
  if (bytes > SNAPSHOT_LIMITS.maxProjectBytes) return;
  const key = snapshotKey(current.userId, query.queryKey);
  const snapshot: QuerySnapshot = {
    key,
    userId: current.userId,
    projectId: owner.projectId,
    workspaceId: owner.workspaceId,
    queryKey: [...query.queryKey],
    data,
    bytes,
    savedAt: query.state.dataUpdatedAt || Date.now(),
  };
  current.snapshots.set(key, snapshot);
  current.pendingSaves.set(key, snapshot);
  current.saveTimer ??= setTimeout(() => {
    current.saveTimer = null;
    void flushSaves(current);
  }, SAVE_DELAY_MS);
}

async function flushSaves(current: Session) {
  if (session !== current || current.pendingSaves.size === 0) return;
  if (!ownsDevice(current)) return;
  const batch = [...current.pendingSaves.values()];
  current.pendingSaves.clear();
  try {
    await current.store.putSnapshots(batch);
    await evictSnapshots(current);
  } catch (error) {
    // Storage full or refused: screens keep working without a copy.
    console.warn("Offline copy not saved:", error);
  }
}

async function evictSnapshots(current: Session) {
  const doomed = snapshotsToEvict(
    [...current.snapshots.values()],
    current.userId,
    [...current.index.kept.values()],
    Date.now(),
  );
  if (doomed.length === 0) return;
  for (const key of doomed) {
    current.snapshots.delete(key);
    current.pendingSaves.delete(key);
  }
  try {
    await current.store.removeSnapshots(doomed);
  } catch {
    // Retried on the next save.
  }
}

/** Shows the stored copy of a query that cannot reach the server. */
function hydrate(current: Session, query: Query) {
  if (query.state.data !== undefined) return;
  const snapshot = current.snapshots.get(
    snapshotKey(current.userId, query.queryKey),
  );
  if (snapshot) {
    current.queryClient.setQueryData(query.queryKey, snapshot.data, {
      updatedAt: snapshot.savedAt,
    });
    return;
  }
  // A task's page from its row on a kept board (or one created offline).
  const [root, taskId] = query.queryKey;
  if (root !== "task" || typeof taskId !== "string") return;
  for (const project of current.index.kept.values()) {
    const board =
      current.queryClient.getQueryData(["tasks", project.projectId]) ??
      current.snapshots.get(
        snapshotKey(current.userId, ["tasks", project.projectId]),
      )?.data;
    const row = boardTask(board, taskId);
    if (row) {
      current.queryClient.setQueryData(query.queryKey, row);
      return;
    }
  }
}

function hydrateAll(current: Session) {
  for (const query of current.queryClient.getQueryCache().getAll()) {
    hydrate(current, query);
  }
}

function lostAccess(current: Session, query: Query) {
  const error = query.state.error;
  if (!(error instanceof HttpError)) return;
  if (error.status !== 403 && error.status !== 404) return;
  const [root, first, second] = query.queryKey;
  if (
    root === "tasks" &&
    typeof first === "string" &&
    query.queryKey.length === 2
  ) {
    if (current.index.kept.has(first)) void forgetProject(first);
  } else if (root === "projects" && typeof second === "string") {
    if (current.index.kept.has(second)) void forgetProject(second);
  } else if (root === "projects" && typeof first === "string") {
    void forgetWorkspace(first);
  }
}

function attachQueryCache(current: Session) {
  const cache = current.queryClient.getQueryCache();
  current.cleanup.push(
    cache.subscribe((event) => {
      if (session !== current) return;
      if (event.type === "added") {
        if (!onlineManager.isOnline() || !state.online) {
          const { query } = event;
          queueMicrotask(() => hydrate(current, query));
        }
        return;
      }
      if (event.type !== "updated") return;
      const { action, query } = event;
      if (action.type === "success" && !action.manual) {
        queueSave(current, query);
      } else if (action.type === "pause") {
        queueMicrotask(() => hydrate(current, query));
      } else if (action.type === "error") {
        if (isNetworkFailure(action.error)) {
          queueMicrotask(() => hydrate(current, query));
        } else {
          lostAccess(current, query);
        }
      }
    }),
  );
}
