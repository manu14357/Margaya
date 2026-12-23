import { HttpError } from "@/lib/http-error";
import { readPreflight, warningCodes } from "@/lib/posting/preflight";
import type {
  OfflineTaskStore,
  OutboxError,
  OutboxItem,
  OutboxKind,
} from "./store";

// The outbox: changes made while offline, kept on the device in the order
// they were made and replayed in that order once the server can be reached.
//
// - Each change carries an idempotency key from the moment it is made, so a
//   replay after a lost answer never runs twice on the server.
// - Changes to the same thing (a task, an inspection run) replay strictly in
//   order: a later one waits while an earlier one is waiting or needs
//   attention. Independent changes do not hold each other up.
// - A change that points at something created offline (a comment on a new
//   task, a photo in an inspection answer) uses its local id,
//   `outbox:<id>`, and waits until that change has synced.
// - A refusal (validation, a locked task, an approval gate, lost access)
//   is never retried or dropped silently: the change "needs attention" with
//   the server's reason until the person retries or discards it.
// - Server trouble (5xx, 429) and lost connections are retried with backoff.

export const OUTBOX_LIMITS = {
  baseRetryMs: 2_000,
  maxRetryMs: 5 * 60_000,
  /** Server errors in a row before a change needs attention. */
  maxServerAttempts: 6,
  /** How long a synced change stays listed as "Synced". */
  keepSyncedMs: 2 * 60_000,
};

export const LOCAL_REF_PREFIX = "outbox:";

export function localRef(id: string) {
  return `${LOCAL_REF_PREFIX}${id}`;
}

export function isLocalRef(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(LOCAL_REF_PREFIX);
}

function refId(value: string) {
  return value.slice(LOCAL_REF_PREFIX.length);
}

/** Ids of the outbox changes a value points at. */
export function refsIn(value: unknown, found = new Set<string>()): Set<string> {
  if (isLocalRef(value)) found.add(refId(value));
  else if (Array.isArray(value))
    for (const entry of value) refsIn(entry, found);
  else if (value && typeof value === "object") {
    for (const entry of Object.values(value)) refsIn(entry, found);
  }
  return found;
}

/** Replaces local ids with the server's ids; throws when one is missing. */
export function resolveRefs<T>(value: T, idOf: (id: string) => string): T {
  if (isLocalRef(value)) return idOf(refId(value)) as T;
  if (Array.isArray(value)) {
    return value.map((entry) => resolveRefs(entry, idOf)) as T;
  }
  if (value && typeof value === "object" && !(value instanceof Blob)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        resolveRefs(entry, idOf),
      ]),
    ) as T;
  }
  return value;
}

export function backoffMs(attempts: number) {
  return Math.min(
    OUTBOX_LIMITS.baseRetryMs * 2 ** Math.max(0, attempts - 1),
    OUTBOX_LIMITS.maxRetryMs,
  );
}

export type Failure =
  | { type: "offline" }
  | { type: "auth" }
  | { type: "transient"; error: OutboxError }
  | { type: "rejected"; error: OutboxError };

const STILL_PROCESSING = /still being processed/i;

/** A JSON refusal's own sentence (a stock conflict names who and what). */
function jsonMessage(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    const message =
      parsed && typeof parsed === "object"
        ? (parsed as { message?: unknown }).message
        : null;
    return typeof message === "string" && message.trim()
      ? message.trim()
      : null;
  } catch {
    return null;
  }
}

function messageOf(error: HttpError) {
  // A posting names its problems as data; their sentences are the reason.
  const problems = readPreflight(error)?.problems;
  const text = problems
    ? problems.map((problem) => problem.message).join(" ")
    : (jsonMessage(error.message) ?? error.message.trim());
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

/** What a failed send means for the change. */
export function classifyFailure(error: unknown): Failure {
  if (error instanceof HttpError) {
    const preflight = readPreflight(error);
    const failure: OutboxError = {
      status: error.status,
      message: messageOf(error),
      ...(preflight?.kind === "warnings" && {
        warnings: warningCodes(preflight.problems),
      }),
    };
    if (error.status === 401) return { type: "auth" };
    if (
      error.status === 408 ||
      error.status === 425 ||
      error.status === 429 ||
      error.status >= 500 ||
      (error.status === 409 && STILL_PROCESSING.test(error.message))
    ) {
      return { type: "transient", error: failure };
    }
    return { type: "rejected", error: failure };
  }
  // Storage refused the bytes (upload-task-attachment's StorageUploadError,
  // told apart by name so this module doesn't load the upload code).
  if (error instanceof Error && error.name === "StorageUploadError") {
    const status = (error as Error & { status?: number }).status ?? 0;
    const failure = { status, message: error.message };
    return status >= 500 || status === 0
      ? { type: "transient", error: failure }
      : { type: "rejected", error: failure };
  }
  // fetch rejects with a TypeError when there is no connection.
  return { type: "offline" };
}

/** The things a change touches: changes to the same one replay in order. */
export function chainKeys(
  item: Pick<OutboxItem, "kind" | "taskId" | "payload"> & { id?: string },
): string[] {
  const keys: string[] = [];
  if (item.kind === "task.create" && item.id)
    keys.push(`task:${localRef(item.id)}`);
  else if (item.kind !== "attachment.upload" && item.taskId) {
    keys.push(`task:${item.taskId}`);
  }
  const { runId, operationId, workspaceId } = item.payload;
  if (typeof runId === "string") keys.push(`run:${runId}`);
  if (typeof operationId === "string") keys.push(`operation:${operationId}`);
  // Stock writes replay in the order they were made: a move out of a place
  // may need the receipt into it, a return the issue before it.
  if (item.kind.startsWith("stock.") && typeof workspaceId === "string") {
    keys.push(`stock:${workspaceId}`);
  }
  return keys;
}

export type SendContext = {
  /** The payload value with local ids replaced by the server's. */
  resolve: <T>(value: T) => T;
  getBlob: (id: string) => Promise<Blob | null>;
  /** Records a finished step, so a retry resumes after it. */
  saveProgress: (progress: Record<string, unknown>) => Promise<void>;
};

/** Sends one change; resolves with the server's answer. */
export type Sender = (
  item: OutboxItem,
  context: SendContext,
) => Promise<unknown>;

export type NewOutboxItem = {
  kind: OutboxKind;
  payload: Record<string, unknown>;
  workspaceId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
  summary: string;
  /** Reuses the key of a request already tried online. */
  idempotencyKey?: string;
};

/** "stopped": another person took over this browser; nothing more is sent. */
export type ProcessOutcome = "idle" | "offline" | "auth" | "busy" | "stopped";

export class OutboxStoppedError extends Error {
  constructor() {
    super("Offline capture stopped: another person signed in");
    this.name = "OutboxStoppedError";
  }
}

type Options = {
  store: OfflineTaskStore;
  userId: string;
  send: Sender;
  now?: () => number;
  newId?: () => string;
  schedule?: (run: () => void, ms: number) => () => void;
  /**
   * The browser still belongs to this person. Checked before every send and
   * write: another tab may have signed them out and someone else in, wiping
   * the store, while this tab still holds their changes in memory.
   */
  isOwner?: () => boolean;
  onOwnerChanged?: () => void;
  onSynced?: (item: OutboxItem, data: unknown) => void;
  onRejected?: (item: OutboxItem) => void;
};

export type Outbox = ReturnType<typeof createOutbox>;

function byOrder(a: OutboxItem, b: OutboxItem) {
  return a.seq - b.seq || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

function resultIdOf(data: unknown): { id?: string } | null {
  if (data && typeof data === "object" && "id" in data) {
    const id = (data as { id: unknown }).id;
    if (typeof id === "string") return { id };
  }
  return null;
}

export function createOutbox({
  store,
  userId,
  send,
  now = Date.now,
  newId = () => crypto.randomUUID(),
  schedule = (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
  isOwner = () => true,
  onOwnerChanged,
  onSynced,
  onRejected,
}: Options) {
  let items: OutboxItem[] = [];
  let snapshot: readonly OutboxItem[] = [];
  let authRequired = false;
  let disposed = false;
  let running: Promise<ProcessOutcome> | null = null;
  let again = false;
  let cancelTimer: (() => void) | null = null;
  let ownerLost = false;
  const listeners = new Set<() => void>();

  /** Stops for good once the browser is no longer this person's. */
  const ownerChanged = () => {
    if (ownerLost) return true;
    if (isOwner()) return false;
    ownerLost = true;
    disposed = true;
    cancelTimer?.();
    cancelTimer = null;
    onOwnerChanged?.();
    return true;
  };

  const publish = () => {
    snapshot = [...items].sort(byOrder);
    for (const listener of [...listeners]) listener();
  };

  const save = async (item: OutboxItem) => {
    items = items.map((entry) => (entry.id === item.id ? item : entry));
    publish();
    if (!disposed && !ownerChanged()) await store.putOutbox(item);
  };

  const find = (id: string) => items.find((item) => item.id === id);

  /** The earlier change this one waits for, if any. */
  function blockedBy(item: OutboxItem): OutboxItem | null {
    const ordered = [...items].sort(byOrder);
    for (const id of refsIn({ payload: item.payload, taskId: item.taskId })) {
      const target = find(id);
      if (!target) continue;
      if (target.state !== "synced") return target;
    }
    const keys = new Set(chainKeys(item));
    if (keys.size === 0) return null;
    for (const earlier of ordered) {
      if (byOrder(earlier, item) >= 0) break;
      if (earlier.state === "synced") continue;
      // Why work stopped says nothing about what comes after it.
      if (earlier.kind === "floor.stop_reason") continue;
      if (chainKeys(earlier).some((key) => keys.has(key))) return earlier;
      // A comment on a task created offline also waits for the create.
      if (keys.has(`task:${localRef(earlier.id)}`)) return earlier;
    }
    return null;
  }

  /** Changes that point at this one, directly or through others. */
  function dependentsOf(id: string): OutboxItem[] {
    const found = new Map<string, OutboxItem>();
    const visit = (target: string) => {
      for (const item of items) {
        if (found.has(item.id) || item.id === id) continue;
        if (
          refsIn({ payload: item.payload, taskId: item.taskId }).has(target)
        ) {
          found.set(item.id, item);
          visit(item.id);
        }
      }
    };
    visit(id);
    return [...found.values()].sort(byOrder);
  }

  function idOf(id: string) {
    const target = find(id);
    const resolved = target?.result?.id;
    if (target?.state !== "synced" || !resolved) {
      throw new Error(`Change ${id} has not synced yet`);
    }
    return resolved;
  }

  function prune() {
    const at = now();
    const referenced = new Set<string>();
    for (const item of items) {
      if (item.state === "synced") continue;
      for (const id of refsIn({ payload: item.payload, taskId: item.taskId })) {
        referenced.add(id);
      }
    }
    const expired = items.filter(
      (item) =>
        item.state === "synced" &&
        !referenced.has(item.id) &&
        at - (item.syncedAt ?? 0) > OUTBOX_LIMITS.keepSyncedMs,
    );
    if (expired.length === 0) return;
    const ids = new Set(expired.map((item) => item.id));
    items = items.filter((item) => !ids.has(item.id));
    publish();
    void store.removeOutbox([...ids]).catch(() => undefined);
  }

  function scheduleNext() {
    cancelTimer?.();
    cancelTimer = null;
    if (disposed) return;
    const at = now();
    const next = items
      .filter((item) => item.state === "waiting" && item.nextAttemptAt > at)
      .reduce(
        (soonest, item) => Math.min(soonest, item.nextAttemptAt),
        Number.POSITIVE_INFINITY,
      );
    const keepSynced = items.some((item) => item.state === "synced");
    const delay = Math.min(
      next - at,
      keepSynced
        ? OUTBOX_LIMITS.keepSyncedMs + 1_000
        : Number.POSITIVE_INFINITY,
    );
    if (Number.isFinite(delay)) {
      cancelTimer = schedule(() => void process(), Math.max(0, delay));
    }
  }

  async function sendOne(item: OutboxItem): Promise<ProcessOutcome | null> {
    let current: OutboxItem = { ...item, state: "syncing" };
    await save(current);
    try {
      const data = await send(current, {
        resolve: (value) => resolveRefs(value, idOf),
        getBlob: (id) => store.getBlob(id),
        saveProgress: async (progress) => {
          current = {
            ...current,
            progress: { ...current.progress, ...progress },
          };
          await save(current);
        },
      });
      current = {
        ...current,
        state: "synced",
        error: null,
        result: resultIdOf(data),
        syncedAt: now(),
      };
      await save(current);
      // The photo is on the server now.
      if (
        current.kind === "attachment.upload" ||
        current.kind === "instruction.photo"
      ) {
        void store.removeBlob(current.id).catch(() => undefined);
      }
      onSynced?.(current, data);
      return null;
    } catch (error) {
      if (ownerChanged()) return "stopped";
      const failure = classifyFailure(error);
      if (failure.type === "offline" || failure.type === "auth") {
        if (failure.type === "auth") authRequired = true;
        await save({ ...current, state: "waiting" });
        return failure.type;
      }
      const attempts = current.attempts + 1;
      if (
        failure.type === "rejected" ||
        attempts >= OUTBOX_LIMITS.maxServerAttempts
      ) {
        current = {
          ...current,
          state: "attention",
          attempts,
          error: failure.error,
        };
        await save(current);
        if (failure.type === "rejected") onRejected?.(current);
        return null;
      }
      await save({
        ...current,
        state: "waiting",
        attempts,
        error: failure.error,
        nextAttemptAt: now() + backoffMs(attempts),
      });
      return null;
    }
  }

  async function runOnce(): Promise<ProcessOutcome> {
    authRequired = false;
    for (const item of [...items].sort(byOrder)) {
      if (ownerChanged()) return "stopped";
      if (disposed) return "idle";
      const latest = find(item.id);
      if (latest?.state !== "waiting" || latest.userId !== userId) continue;
      if (latest.nextAttemptAt > now()) continue;
      if (blockedBy(latest)) continue;
      const stop = await sendOne(latest);
      if (stop) return stop;
    }
    return "idle";
  }

  async function process(): Promise<ProcessOutcome> {
    if (disposed) return "idle";
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      let outcome: ProcessOutcome = "idle";
      try {
        do {
          again = false;
          outcome = await runOnce();
        } while (again && outcome === "idle" && !disposed);
        prune();
        return outcome;
      } finally {
        running = null;
        scheduleNext();
      }
    })();
    return running;
  }

  return {
    /** The current user's changes, in replay order (a stable reference). */
    items: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Reads what the device holds; a change cut off mid-send waits again. */
    async load() {
      const stored = (await store.listOutbox()).filter(
        (item) => item.userId === userId,
      );
      items = stored.map((item) =>
        item.state === "syncing"
          ? { ...item, state: "waiting" as const }
          : item,
      );
      publish();
      scheduleNext();
    },
    async enqueue(input: NewOutboxItem, blob?: Blob): Promise<OutboxItem> {
      if (ownerChanged()) throw new OutboxStoppedError();
      const id = newId();
      const at = now();
      const item: OutboxItem = {
        id,
        userId,
        seq: items.reduce((max, entry) => Math.max(max, entry.seq), 0) + 1,
        kind: input.kind,
        payload: input.payload,
        idempotencyKey: input.idempotencyKey ?? `outbox-${id}`,
        workspaceId: input.workspaceId ?? null,
        projectId: input.projectId ?? null,
        taskId: input.taskId ?? null,
        summary: input.summary,
        state: "waiting",
        attempts: 0,
        nextAttemptAt: at,
        error: null,
        result: null,
        progress: null,
        createdAt: at,
        syncedAt: null,
      };
      // The photo first: an item never points at bytes that are not stored.
      if (blob) await store.putBlob(id, blob);
      await store.putOutbox(item);
      items = [...items, item];
      publish();
      return item;
    },
    process,
    blockedBy,
    /** An earlier change to the same thing is on its way to the server. */
    isSending(change: NewOutboxItem): boolean {
      const keys = chainKeys({ ...change, taskId: change.taskId ?? null });
      return items.some(
        (item) =>
          (item.state === "waiting" || item.state === "syncing") &&
          chainKeys(item).some((key) => keys.includes(key)),
      );
    },
    dependentsOf,
    /** A synced change's server id, or null. */
    serverIdOf(id: string): string | null {
      const target = find(id);
      return target?.state === "synced" ? (target.result?.id ?? null) : null;
    },
    /**
     * Sends a change that needs attention again, with the same key. After
     * warnings, sending it again accepts them: the person has read them.
     */
    async retry(id: string) {
      const item = find(id);
      if (item?.state !== "attention") return;
      const accepted = item.error?.warnings;
      await save({
        ...item,
        ...(accepted && {
          payload: { ...item.payload, acknowledgedWarnings: accepted },
        }),
        state: "waiting",
        attempts: 0,
        error: null,
        nextAttemptAt: now(),
      });
      void process();
    },
    /** Tries every waiting change now, skipping its backoff. */
    async retryAll() {
      const at = now();
      for (const item of items) {
        if (item.state === "waiting" && item.nextAttemptAt > at) {
          await save({ ...item, nextAttemptAt: at });
        }
      }
      return process();
    },
    /** Deletes a change and every change that depends on it. */
    async discard(id: string): Promise<string[]> {
      const item = find(id);
      if (!item || item.state === "syncing") return [];
      const ids = [id, ...dependentsOf(id).map((entry) => entry.id)];
      const doomed = new Set(ids);
      items = items.filter((entry) => !doomed.has(entry.id));
      publish();
      await store.removeOutbox(ids);
      void process();
      return ids;
    },
    needsSignIn: () => authRequired,
    dispose() {
      disposed = true;
      cancelTimer?.();
      cancelTimer = null;
      listeners.clear();
    },
  };
}
