import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import {
  backoffMs,
  classifyFailure,
  createOutbox,
  localRef,
  OUTBOX_LIMITS,
  OutboxStoppedError,
  type Sender,
} from "./outbox";
import { createMemoryStore, type OutboxItem } from "./store";

function setup(send: Sender, userId = "user-1") {
  let clock = 1_000_000;
  let id = 0;
  const store = createMemoryStore();
  const timers: Array<{ run: () => void; ms: number }> = [];
  const outbox = createOutbox({
    store,
    userId,
    send,
    now: () => clock,
    newId: () => `item-${++id}`,
    schedule: (run, ms) => {
      timers.push({ run, ms });
      return () => undefined;
    },
  });
  return {
    store,
    outbox,
    timers,
    advance: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  };
}

const offline = () => new TypeError("Failed to fetch");

describe("outbox", () => {
  it("replays changes in the order they were made, each with its own key", async () => {
    const sent: Array<[string, string]> = [];
    const { outbox } = setup(async (item) => {
      sent.push([item.kind, item.idempotencyKey]);
      return { id: `server-${item.id}` };
    });
    await outbox.enqueue({
      kind: "task.status",
      taskId: "t1",
      summary: "Move",
      payload: { taskId: "t1", status: "done" },
    });
    await outbox.enqueue({
      kind: "comment.create",
      taskId: "t2",
      summary: "Note",
      payload: { taskId: "t2", comment: "Note" },
    });

    expect(await outbox.process()).toBe("idle");
    expect(sent).toEqual([
      ["task.status", "outbox-item-1"],
      ["comment.create", "outbox-item-2"],
    ]);
    expect(outbox.items().map((item) => item.state)).toEqual([
      "synced",
      "synced",
    ]);
  });

  it("keeps the idempotency key across retries and reloads", async () => {
    const keys: string[] = [];
    let fail = true;
    const { outbox, store, advance } = setup(async (item) => {
      keys.push(item.idempotencyKey);
      if (fail) throw new HttpError(503, "Down for maintenance");
      return { id: "comment-1" };
    });
    await outbox.enqueue({
      kind: "comment.create",
      taskId: "t1",
      summary: "Valve leaks",
      payload: { taskId: "t1", comment: "Valve leaks" },
      idempotencyKey: "outbox-first-try",
    });
    await outbox.process();
    fail = false;

    // A reload: a new outbox over the same storage.
    const reloaded = createOutbox({
      store,
      userId: "user-1",
      send: async (item) => {
        keys.push(item.idempotencyKey);
        return { id: "comment-1" };
      },
      now: () => Date.now() + 10 * 60_000,
    });
    await reloaded.load();
    advance(0);
    await reloaded.process();

    expect(new Set(keys)).toEqual(new Set(["outbox-first-try"]));
    expect(reloaded.items()[0].state).toBe("synced");
  });

  it("backs off on server errors and needs attention after too many", async () => {
    const send = vi.fn(async () => {
      throw new HttpError(500, "Internal Server Error");
    });
    const { outbox, advance, now } = setup(send);
    await outbox.enqueue({
      kind: "task.status",
      taskId: "t1",
      summary: "Move",
      payload: { taskId: "t1", status: "done" },
    });

    await outbox.process();
    let [item] = outbox.items();
    expect(item.state).toBe("waiting");
    expect(item.attempts).toBe(1);
    expect(item.nextAttemptAt).toBe(now() + backoffMs(1));

    // Not due yet: nothing is sent.
    await outbox.process();
    expect(send).toHaveBeenCalledTimes(1);

    for (
      let attempt = 2;
      attempt <= OUTBOX_LIMITS.maxServerAttempts;
      attempt++
    ) {
      advance(OUTBOX_LIMITS.maxRetryMs);
      await outbox.process();
    }
    [item] = outbox.items();
    expect(item.state).toBe("attention");
    expect(item.error).toEqual({
      status: 500,
      message: "Internal Server Error",
    });
    expect(backoffMs(1)).toBeLessThan(backoffMs(3));
    expect(backoffMs(50)).toBe(OUTBOX_LIMITS.maxRetryMs);
  });

  it("stops at a lost connection and leaves the change waiting", async () => {
    const send = vi.fn(async () => {
      throw offline();
    });
    const { outbox } = setup(send);
    for (const taskId of ["t1", "t2"]) {
      await outbox.enqueue({
        kind: "task.status",
        taskId,
        summary: taskId,
        payload: { taskId, status: "done" },
      });
    }
    expect(await outbox.process()).toBe("offline");
    expect(send).toHaveBeenCalledTimes(1);
    expect(outbox.items().map((item) => [item.state, item.attempts])).toEqual([
      ["waiting", 0],
      ["waiting", 0],
    ]);
  });

  it("waits for sign-in when the session ended", async () => {
    const { outbox } = setup(async () => {
      throw new HttpError(401, "Unauthorized");
    });
    await outbox.enqueue({
      kind: "comment.create",
      taskId: "t1",
      summary: "x",
      payload: { taskId: "t1", comment: "x" },
    });
    expect(await outbox.process()).toBe("auth");
    expect(outbox.needsSignIn()).toBe(true);
    expect(outbox.items()[0].state).toBe("waiting");
  });

  it("surfaces a refused move with the server's reason, holds later changes to that task and lets the person retry", async () => {
    let locked = true;
    const sent: string[] = [];
    const { outbox } = setup(async (item) => {
      sent.push(`${item.kind}:${item.taskId}`);
      if (item.kind === "task.status" && item.taskId === "t1" && locked) {
        throw new HttpError(
          409,
          "Moving into Released needs an approval first.",
        );
      }
      return { id: `server-${item.id}` };
    });
    const move = await outbox.enqueue({
      kind: "task.status",
      taskId: "t1",
      summary: "Release",
      payload: { taskId: "t1", status: "released" },
    });
    await outbox.enqueue({
      kind: "comment.create",
      taskId: "t1",
      summary: "Released",
      payload: { taskId: "t1", comment: "Released" },
    });
    await outbox.enqueue({
      kind: "comment.create",
      taskId: "t2",
      summary: "Other task",
      payload: { taskId: "t2", comment: "Other task" },
    });

    await outbox.process();
    const [first, second, third] = outbox.items();
    expect(first.state).toBe("attention");
    expect(first.error).toEqual({
      status: 409,
      message: "Moving into Released needs an approval first.",
    });
    // Same task: held behind the refused move, never dropped.
    expect(second.state).toBe("waiting");
    expect(outbox.blockedBy(second)?.id).toBe(move.id);
    // Another task goes ahead.
    expect(third.state).toBe("synced");
    expect(sent).toEqual(["task.status:t1", "comment.create:t2"]);

    locked = false;
    await outbox.retry(move.id);
    await outbox.process();
    expect(outbox.items().map((item) => item.state)).toEqual([
      "synced",
      "synced",
      "synced",
    ]);
    // The retry reused the change's key.
    expect(outbox.items()[0].idempotencyKey).toBe(move.idempotencyKey);
  });

  it("sends changes to a task created offline once it exists, with its real id", async () => {
    const sent: OutboxItem[] = [];
    const { outbox } = setup(async (item, context) => {
      const payload = context.resolve(item.payload);
      sent.push({ ...item, payload });
      return item.kind === "task.create"
        ? { id: "task-real" }
        : { id: `server-${item.id}` };
    });
    const created = await outbox.enqueue({
      kind: "task.create",
      projectId: "p1",
      summary: "Broken pallet",
      payload: { projectId: "p1", title: "Broken pallet" },
    });
    const photo = await outbox.enqueue(
      {
        kind: "attachment.upload",
        taskId: localRef(created.id),
        summary: "pallet.jpg",
        payload: { taskId: localRef(created.id), filename: "pallet.jpg" },
      },
      new Blob(["jpeg"]),
    );
    await outbox.enqueue({
      kind: "comment.create",
      taskId: localRef(created.id),
      summary: "See photo",
      payload: {
        taskId: localRef(created.id),
        comment: "See photo",
        photo: localRef(photo.id),
      },
    });

    await outbox.process();
    expect(sent.map((item) => item.payload.taskId ?? null)).toEqual([
      null,
      "task-real",
      "task-real",
    ]);
    expect(sent[2].payload.photo).toBe(`server-${photo.id}`);
    expect(outbox.serverIdOf(created.id)).toBe("task-real");
  });

  it("holds a change that points at one needing attention", async () => {
    const { outbox } = setup(async (item) => {
      if (item.kind === "task.create") {
        throw new HttpError(403, "Missing task:create permission");
      }
      return {};
    });
    const created = await outbox.enqueue({
      kind: "task.create",
      projectId: "p1",
      summary: "New",
      payload: { projectId: "p1", title: "New" },
    });
    const comment = await outbox.enqueue({
      kind: "comment.create",
      taskId: localRef(created.id),
      summary: "c",
      payload: { taskId: localRef(created.id), comment: "c" },
    });
    await outbox.process();
    expect(outbox.items().map((item) => item.state)).toEqual([
      "attention",
      "waiting",
    ]);
    expect(outbox.dependentsOf(created.id).map((item) => item.id)).toEqual([
      comment.id,
    ]);
  });

  it("discards a change with everything that depends on it", async () => {
    const { outbox, store } = setup(async () => {
      throw new HttpError(404, "Project not found");
    });
    const created = await outbox.enqueue({
      kind: "task.create",
      projectId: "p1",
      summary: "New",
      payload: { projectId: "p1", title: "New" },
    });
    await outbox.enqueue(
      {
        kind: "attachment.upload",
        taskId: localRef(created.id),
        summary: "a.jpg",
        payload: { taskId: localRef(created.id) },
      },
      new Blob(["x"]),
    );
    const other = await outbox.enqueue({
      kind: "comment.create",
      taskId: "t9",
      summary: "kept",
      payload: { taskId: "t9", comment: "kept" },
    });
    await outbox.process();

    const removed = await outbox.discard(created.id);
    expect(removed).toHaveLength(2);
    expect(outbox.items().map((item) => item.id)).toEqual([other.id]);
    expect(store.outbox.size).toBe(1);
    expect(store.blobs.size).toBe(0);
  });

  it("resumes a change cut off mid-send and ignores another person's", async () => {
    const store = createMemoryStore();
    const base: OutboxItem = {
      id: "a",
      userId: "user-1",
      seq: 1,
      kind: "comment.create",
      payload: { taskId: "t1", comment: "x" },
      idempotencyKey: "outbox-a",
      workspaceId: null,
      projectId: null,
      taskId: "t1",
      summary: "x",
      state: "syncing",
      attempts: 0,
      nextAttemptAt: 0,
      error: null,
      result: null,
      progress: null,
      createdAt: 1,
      syncedAt: null,
    };
    await store.putOutbox(base);
    await store.putOutbox({ ...base, id: "b", userId: "user-2" });
    const outbox = createOutbox({
      store,
      userId: "user-1",
      send: async () => ({}),
    });
    await outbox.load();
    expect(outbox.items().map((item) => [item.id, item.state])).toEqual([
      ["a", "waiting"],
    ]);
  });

  it("lists synced changes for a while, then forgets them", async () => {
    const { outbox, advance, store } = setup(async () => ({ id: "x" }));
    await outbox.enqueue({
      kind: "comment.create",
      taskId: "t1",
      summary: "x",
      payload: { taskId: "t1", comment: "x" },
    });
    await outbox.process();
    expect(outbox.items()[0].state).toBe("synced");
    advance(OUTBOX_LIMITS.keepSyncedMs + 1);
    await outbox.process();
    expect(outbox.items()).toHaveLength(0);
    expect(store.outbox.size).toBe(0);
  });

  it("removes an uploaded photo's bytes but keeps its result for later changes", async () => {
    const { outbox, store } = setup(async (item) => ({
      id: `server-${item.id}`,
    }));
    const photo = await outbox.enqueue(
      {
        kind: "attachment.upload",
        taskId: "t1",
        summary: "a.jpg",
        payload: { taskId: "t1" },
      },
      new Blob(["x"]),
    );
    await outbox.process();
    await Promise.resolve();
    expect(store.blobs.has(photo.id)).toBe(false);
    expect(outbox.serverIdOf(photo.id)).toBe(`server-${photo.id}`);
  });

  it("stops sending and storing once another person owns the browser", async () => {
    let owner = "user-1";
    const store = createMemoryStore();
    const onOwnerChanged = vi.fn();
    const sent: string[] = [];
    const outbox = createOutbox({
      store,
      userId: "user-1",
      isOwner: () => owner === "user-1",
      onOwnerChanged,
      schedule: () => () => undefined,
      send: async (item) => {
        sent.push(item.summary);
        // Another tab signs this person out (wiping the store) and someone
        // else in while the first change is on its way.
        owner = "user-2";
        await store.clear();
        return { id: "server-1" };
      },
    });
    for (const summary of ["First", "Second"]) {
      await outbox.enqueue({
        kind: "comment.create",
        taskId: `t-${summary}`,
        summary,
        payload: { taskId: `t-${summary}`, comment: summary },
      });
    }

    expect(await outbox.process()).toBe("stopped");

    expect(sent).toEqual(["First"]);
    expect(onOwnerChanged).toHaveBeenCalledTimes(1);
    // Nothing of the first person's is written back into the wiped store.
    expect(store.outbox.size).toBe(0);
    await expect(
      outbox.enqueue({
        kind: "comment.create",
        taskId: "t3",
        summary: "Third",
        payload: { taskId: "t3", comment: "Third" },
      }),
    ).rejects.toThrow(OutboxStoppedError);
    expect(store.outbox.size).toBe(0);
  });
});

describe("classifyFailure", () => {
  it("tells lost connections, sessions, server trouble and refusals apart", () => {
    expect(classifyFailure(offline()).type).toBe("offline");
    expect(classifyFailure(new HttpError(401, "")).type).toBe("auth");
    for (const status of [408, 429, 500, 502, 503]) {
      expect(classifyFailure(new HttpError(status, "")).type).toBe("transient");
    }
    expect(
      classifyFailure(
        new HttpError(
          409,
          "A request with this Idempotency-Key is still being processed.",
        ),
      ).type,
    ).toBe("transient");
    for (const status of [400, 403, 404, 409, 422]) {
      expect(classifyFailure(new HttpError(status, "No")).type).toBe(
        "rejected",
      );
    }
    const storage = Object.assign(new Error("Storage rejected the upload"), {
      name: "StorageUploadError",
      status: 403,
    });
    expect(classifyFailure(storage).type).toBe("rejected");
  });

  it("asks before it accepts a floor action's warnings", async () => {
    const problem = {
      code: "lot_on_hold",
      severity: "warn",
      message: "L-1 is on hold.",
    };
    const sent: OutboxItem[] = [];
    const { outbox } = setup(async (item) => {
      sent.push(item);
      if (item.payload.acknowledgedWarnings || item.kind !== "floor.start") {
        return {};
      }
      throw new HttpError(
        409,
        JSON.stringify({ code: "PREFLIGHT_WARNINGS", problems: [problem] }),
      );
    });
    const at = { workspaceId: "w1", operationId: "o1" };
    await outbox.enqueue({
      kind: "floor.start",
      summary: "WO-1 · Cut",
      payload: { ...at, input: { kind: "labour" } },
    });
    await outbox.enqueue({
      kind: "floor.pause",
      summary: "WO-1 · Cut",
      payload: { ...at, input: {} },
    });
    await outbox.enqueue({
      kind: "floor.start",
      summary: "WO-2 · Cut",
      payload: {
        ...at,
        operationId: "o2",
        input: {},
        acknowledgedWarnings: ["lot_on_hold"],
      },
    });
    await outbox.process();
    const states = () => outbox.items().map((item) => item.state);
    // The pause of the same operation waits; another operation does not.
    expect(states()).toEqual(["attention", "waiting", "synced"]);
    expect(outbox.items()[0]?.error).toMatchObject({
      status: 409,
      message: "L-1 is on hold.",
      warnings: ["lot_on_hold"],
    });

    await outbox.retry(outbox.items()[0]?.id ?? "");
    await outbox.process();
    expect(states()).toEqual(["synced", "synced", "synced"]);
    const starts = sent.filter((item) => item.payload.operationId === "o1");
    expect(starts[1]?.payload.acknowledgedWarnings).toEqual(["lot_on_hold"]);
    expect(starts[1]?.idempotencyKey).toBe(starts[0]?.idempotencyKey);
  });

  it("never holds work up for a refused reason", async () => {
    const { outbox } = setup(async (item) => {
      if (item.kind !== "floor.stop_reason") return {};
      throw new HttpError(400, "Choose a reason from the list");
    });
    const payload = { workspaceId: "w1", operationId: "o1", input: {} };
    for (const kind of [
      "floor.pause",
      "floor.stop_reason",
      "floor.start",
    ] as const) {
      await outbox.enqueue({ kind, summary: "WO-1", payload });
    }
    await outbox.process();
    expect(outbox.items().map((item) => item.state)).toEqual([
      "synced",
      "attention",
      "synced",
    ]);
  });

  it("sends a run's photo, its answer and its finish in order, then the operation", async () => {
    const sent: unknown[] = [];
    const { outbox, store } = setup(async (item, context) => {
      sent.push([item.kind, context.resolve(item.payload.answer ?? null)]);
      return item.kind === "instruction.photo" ? { id: "file1" } : {};
    });
    const run = { workspaceId: "w1", runId: "run1", operationId: "o1" };
    const photo = await outbox.enqueue(
      { kind: "instruction.photo", summary: "Photo", payload: run },
      new Blob(["x"]),
    );
    await outbox.enqueue({
      kind: "instruction.answer",
      summary: "Photo of the weld",
      payload: {
        ...run,
        stepId: "s1",
        answer: { fileId: localRef(photo.id) },
      },
    });
    await outbox.enqueue({
      kind: "instruction.finish",
      summary: "WI-1",
      payload: run,
    });
    const finish = {
      kind: "floor.finish" as const,
      summary: "WO-1",
      payload: { workspaceId: "w1", operationId: "o1", input: {} },
    };
    expect(outbox.isSending(finish)).toBe(true);
    expect(
      outbox.isSending({
        ...finish,
        payload: { ...finish.payload, operationId: "o2" },
      }),
    ).toBe(false);
    await outbox.enqueue(finish);
    await outbox.process();
    expect(sent).toEqual([
      ["instruction.photo", null],
      ["instruction.answer", { fileId: "file1" }],
      ["instruction.finish", null],
      ["floor.finish", null],
    ]);
    // The photo left the device with it.
    expect(await store.blobBytes()).toBe(0);
    expect(outbox.isSending(finish)).toBe(false);
  });
});
