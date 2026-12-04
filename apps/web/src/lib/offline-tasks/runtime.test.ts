import { onlineManager, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";

const send = vi.hoisted(() => vi.fn());
vi.mock("./executors", () => ({ sendOutboxItem: send }));
// Kept projects are fetched ahead while online; no server here.
const unreachable = vi.hoisted(
  () => () => Promise.reject(new TypeError("Failed to fetch")),
);
vi.mock("@/fetchers/task/get-tasks", () => ({ default: unreachable }));
vi.mock("@/fetchers/column/get-columns", () => ({ default: unreachable }));
vi.mock("@/fetchers/custom-field/get-custom-fields-by-project", () => ({
  default: unreachable,
}));
vi.mock("@/fetchers/label/get-label-by-workspace", () => ({
  default: unreachable,
}));
vi.mock("@/fetchers/workspace-user/get-active-workspace-users", () => ({
  default: unreachable,
}));
vi.mock("@/fetchers/inspection/inspection", () => ({
  listChecklists: unreachable,
}));
const listProjects = vi.hoisted(() => vi.fn());
vi.mock("@/fetchers/project/get-projects", () => ({ default: listProjects }));

import {
  clearOfflineTasks,
  getOfflineTasksState,
  sendOrQueue,
  setOfflineTaskStoreForTests,
  setProjectKept,
  startOfflineTasks,
  stopOfflineTasks,
  syncNow,
} from "./runtime";
import { createMemoryStore } from "./store";

const OWNER_KEY = "margaya:offline-tasks-owner";

const kept = (projectId: string, pinned: boolean, workspaceId = "w1") => ({
  key: `u1:${projectId}`,
  userId: "u1",
  projectId,
  workspaceId,
  name: projectId,
  pinned,
  openedAt: 1,
});

const comment = (taskId = "t1") => ({
  kind: "comment.create" as const,
  taskId,
  summary: "Leak at dock 3",
  payload: { taskId, comment: "Leak at dock 3" },
});

async function flush() {
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
}

describe("offline task runtime", () => {
  let store: ReturnType<typeof createMemoryStore>;
  let queryClient: QueryClient;

  beforeEach(() => {
    store = createMemoryStore();
    setOfflineTaskStoreForTests(store);
    queryClient = new QueryClient();
    send.mockReset();
    send.mockResolvedValue({ id: "server-id" });
    listProjects.mockReset();
    listProjects.mockImplementation(unreachable);
    window.localStorage.clear();
    onlineManager.setOnline(true);
  });

  afterEach(async () => {
    stopOfflineTasks();
    onlineManager.setOnline(true);
  });

  it("sends at once with an idempotency key while online", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    const direct = vi.fn(async (key?: string) => ({ id: "c1", key }));

    const outcome = await sendOrQueue({ change: comment(), direct });

    expect(outcome.queued).toBe(false);
    expect(direct).toHaveBeenCalledWith(expect.stringMatching(/^outbox-/));
    expect(store.outbox.size).toBe(0);
  });

  it("queues with the same key when the connection drops mid-request", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    let usedKey: string | undefined;
    const outcome = await sendOrQueue({
      change: comment(),
      direct: async (key) => {
        usedKey = key;
        throw new TypeError("Failed to fetch");
      },
    });

    expect(outcome.queued).toBe(true);
    if (!outcome.queued) return;
    expect(outcome.item.idempotencyKey).toBe(usedKey);
    expect(getOfflineTasksState().items).toHaveLength(1);
  });

  it("does not swallow a refusal: the caller sees it", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    await expect(
      sendOrQueue({
        change: comment(),
        direct: async () => {
          throw new HttpError(409, "This task is locked");
        },
      }),
    ).rejects.toThrow("This task is locked");
    expect(store.outbox.size).toBe(0);
  });

  it("queues while offline and replays when the connection is back", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    onlineManager.setOnline(false);
    const direct = vi.fn();
    const outcome = await sendOrQueue({ change: comment(), direct });
    expect(outcome.queued).toBe(true);
    expect(direct).not.toHaveBeenCalled();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    onlineManager.setOnline(true);
    await flush();
    await syncNow();

    expect(send).toHaveBeenCalledTimes(1);
    expect(getOfflineTasksState().items[0].state).toBe("synced");
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["activities", "t1"],
    });
  });

  it("wipes queued changes, photos and copies on sign-out", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    onlineManager.setOnline(false);
    await sendOrQueue({
      change: { ...comment(), kind: "attachment.upload" },
      direct: vi.fn(),
      blob: new Blob(["jpeg"]),
    });
    await setProjectKept(
      { projectId: "p1", workspaceId: "w1", name: "Dock" },
      true,
    );
    expect(store.outbox.size).toBe(1);
    expect(store.blobs.size).toBe(1);
    expect(store.kept.size).toBe(1);

    await clearOfflineTasks();

    expect(store.outbox.size).toBe(0);
    expect(store.blobs.size).toBe(0);
    expect(store.kept.size).toBe(0);
    expect(getOfflineTasksState().enabled).toBe(false);
    expect(window.localStorage.getItem("margaya:offline-tasks-owner")).toBe(
      null,
    );
  });

  it("never keeps or sends one person's changes in another's session", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    onlineManager.setOnline(false);
    await sendOrQueue({ change: comment(), direct: vi.fn() });
    // u1's session ended without a sign-out; u2 signs in on this browser.
    stopOfflineTasks();
    onlineManager.setOnline(true);

    await startOfflineTasks({ userId: "u2", queryClient, sharedDevice: false });
    await flush();

    expect(store.outbox.size).toBe(0);
    expect(getOfflineTasksState().items).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps a person's own changes across a restart", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    onlineManager.setOnline(false);
    await sendOrQueue({ change: comment(), direct: vi.fn() });
    stopOfflineTasks();

    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    expect(getOfflineTasksState().items).toHaveLength(1);
  });

  it("keeps nothing on a shared device and sends changes directly", async () => {
    await store.putKept({
      key: "u0:p1",
      userId: "u0",
      projectId: "p1",
      workspaceId: "w1",
      name: "Left behind",
      pinned: true,
      openedAt: 1,
    });

    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: true });

    expect(store.kept.size).toBe(0);
    expect(getOfflineTasksState().enabled).toBe(false);
    const direct = vi.fn(async () => ({ id: "c1" }));
    const outcome = await sendOrQueue({ change: comment(), direct });
    expect(outcome.queued).toBe(false);
    // No idempotency key, no outbox: exactly the online behaviour.
    expect(direct).toHaveBeenCalledWith();
    expect(store.outbox.size).toBe(0);
  });

  it("shows a kept project's stored board when the server can't be reached", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    onlineManager.setOnline(false);
    await setProjectKept(
      { projectId: "p1", workspaceId: "w1", name: "Dock" },
      true,
    );
    const board = {
      columns: [{ id: "to-do", tasks: [{ id: "t1", projectId: "p1" }] }],
      plannedTasks: [],
      archivedTasks: [],
    };
    await queryClient.fetchQuery({
      queryKey: ["tasks", "p1"],
      queryFn: async () => board,
      networkMode: "always",
    });
    await new Promise((r) => setTimeout(r, 1_600));
    expect(store.snapshots.size).toBe(1);

    // A fresh tab (empty cache) while offline: the stored copy shows.
    stopOfflineTasks();
    const fresh = new QueryClient();
    await startOfflineTasks({
      userId: "u1",
      queryClient: fresh,
      sharedDevice: false,
    });
    fresh.getQueryCache().build(fresh, { queryKey: ["tasks", "p1"] });
    fresh.getQueryCache().build(fresh, { queryKey: ["task", "t1"] });
    await flush();

    expect(fresh.getQueryData(["tasks", "p1"])).toEqual(board);
    expect(fresh.getQueryData(["task", "t1"])).toEqual({
      id: "t1",
      projectId: "p1",
    });
  });

  it("forgets a kept project once the server says it is out of reach", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    onlineManager.setOnline(false);
    await setProjectKept(
      { projectId: "p1", workspaceId: "w1", name: "Dock" },
      true,
    );
    await queryClient
      .fetchQuery({
        queryKey: ["tasks", "p1"],
        queryFn: async () => {
          throw new HttpError(404, "Project not found");
        },
        retry: false,
        networkMode: "always",
      })
      .catch(() => undefined);
    await flush();

    expect(getOfflineTasksState().kept).toHaveLength(0);
    expect(store.kept.size).toBe(0);
  });

  it("never replays one person's changes after another tab switched people", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    onlineManager.setOnline(false);
    await sendOrQueue({ change: comment(), direct: vi.fn() });
    expect(store.outbox.size).toBe(1);

    // Tab 2: u1 signs out (wiping storage), u2 signs in. No storage event
    // reached this tab.
    await store.clear();
    window.localStorage.setItem(OWNER_KEY, "u2");
    onlineManager.setOnline(true);
    await flush();
    await syncNow();

    expect(send).not.toHaveBeenCalled();
    expect(store.outbox.size).toBe(0);
    expect(getOfflineTasksState().enabled).toBe(false);
    expect(window.localStorage.getItem(OWNER_KEY)).toBe("u2");
  });

  it("stops when another tab signs out", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    expect(getOfflineTasksState().enabled).toBe(true);

    window.localStorage.removeItem(OWNER_KEY);
    window.dispatchEvent(new StorageEvent("storage", { key: OWNER_KEY }));

    expect(getOfflineTasksState().enabled).toBe(false);
    // Changes made now go straight to the server, never into the outbox.
    const direct = vi.fn(async () => ({ id: "c1" }));
    const outcome = await sendOrQueue({ change: comment(), direct });
    expect(outcome.queued).toBe(false);
    expect(store.outbox.size).toBe(0);
  });

  it("ignores other storage keys and its own person signing in elsewhere", async () => {
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });

    window.localStorage.setItem("something-else", "x");
    window.dispatchEvent(
      new StorageEvent("storage", { key: "something-else" }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key: OWNER_KEY }));

    expect(getOfflineTasksState().enabled).toBe(true);
  });

  it("forgets kept projects, pinned or recent, the person can no longer list", async () => {
    window.localStorage.setItem(OWNER_KEY, "u1");
    await store.putKept(kept("p1", true));
    await store.putKept(kept("p2", false));
    await store.putKept(kept("p3", false, "w2"));
    listProjects.mockImplementation(async ({ workspaceId }) => {
      if (workspaceId === "w2") throw new HttpError(403, "No access");
      return [{ id: "p1" }];
    });

    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    await flush();

    expect(listProjects).toHaveBeenCalledWith({
      workspaceId: "w1",
      includeArchived: "true",
    });
    expect(getOfflineTasksState().kept.map((p) => p.projectId)).toEqual(["p1"]);
    expect([...store.kept.keys()]).toEqual(["u1:p1"]);
  });

  it("keeps kept projects when the list can't be reached", async () => {
    window.localStorage.setItem(OWNER_KEY, "u1");
    await store.putKept(kept("p1", false));

    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    await flush();

    expect(getOfflineTasksState().kept).toHaveLength(1);
  });

  it("forgets a project after a refused change only when access is really gone", async () => {
    window.localStorage.setItem(OWNER_KEY, "u1");
    await store.putKept(kept("p1", true));
    await store.putKept(kept("p2", false));
    listProjects.mockResolvedValue([{ id: "p1" }, { id: "p2" }]);
    await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
    await flush();
    expect(getOfflineTasksState().kept).toHaveLength(2);

    onlineManager.setOnline(false);
    for (const projectId of ["p1", "p2"]) {
      await sendOrQueue({
        change: { ...comment(`t-${projectId}`), projectId, workspaceId: "w1" },
        direct: vi.fn(),
      });
    }
    // p1's task was deleted (404), p2 was made restricted (403).
    send.mockRejectedValueOnce(new HttpError(404, "Task not found"));
    send.mockRejectedValueOnce(new HttpError(403, "No access"));
    listProjects.mockResolvedValue([{ id: "p1" }]);
    onlineManager.setOnline(true);
    await flush();
    await syncNow();
    await flush();

    expect(getOfflineTasksState().items.map((item) => item.state)).toEqual([
      "attention",
      "attention",
    ]);
    expect(getOfflineTasksState().kept.map((p) => p.projectId)).toEqual(["p1"]);
  });
});
