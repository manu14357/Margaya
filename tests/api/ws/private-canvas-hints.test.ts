import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A private page's canvas (page-canvas/) is as hidden as its page: its
// board hints never go out to the whole project. The database answers the
// "is this a private page's canvas" lookup.
const m = vi.hoisted(() => ({ privateCanvas: false, fail: false }));

vi.mock("../../../apps/api/src/database", () => {
  const chain: Record<string, unknown> = {};
  for (const name of ["select", "from", "where", "innerJoin", "leftJoin"]) {
    chain[name] = () => chain;
  }
  chain.limit = async () => {
    if (m.fail) throw new Error("database down");
    return m.privateCanvas ? [{ id: "page-1" }] : [];
  };
  return { default: chain };
});

const { publishEvent } = await import("../../../apps/api/src/events");
const {
  addConnection,
  initializeWebSocketAdapter,
  removeConnection,
  shutdownWebSocketAdapter,
} = await import("../../../apps/api/src/ws/index");

type FakeWs = { send: ReturnType<typeof vi.fn> };

function makeFakeWs() {
  return {
    send: vi.fn(),
    close: vi.fn(),
    readyState: 1,
    raw: undefined,
    url: null,
    protocol: null,
  } as never;
}

function sent(ws: unknown) {
  return (ws as FakeWs).send.mock.calls.map((call) => JSON.parse(call[0]));
}

const ids = {
  projectId: "proj-pc",
  workspaceId: "workspace-1",
  userId: "user-1",
};

describe("board hints for a private page's canvas", () => {
  let connections: Array<[string, ReturnType<typeof addConnection>]> = [];

  beforeEach(async () => {
    delete process.env.REDIS_URL;
    m.privateCanvas = false;
    m.fail = false;
    await initializeWebSocketAdapter();
    connections = [];
  });

  afterEach(async () => {
    for (const [projectId, connection] of connections) {
      removeConnection(projectId, connection);
    }
    await shutdownWebSocketAdapter();
  });

  function watch(windowId: string) {
    const ws = makeFakeWs();
    connections.push([
      ids.projectId,
      addConnection(ids.projectId, ws, "user-2", windowId),
    ]);
    return ws;
  }

  const events: [string, Record<string, unknown>][] = [
    ["whiteboard.created", { title: "Plan" }],
    ["whiteboard.updated", { change: "unpublished" }],
    ["whiteboard.content_saved", { contentVersion: 2 }],
    ["whiteboard.versions_changed", {}],
    ["whiteboard.comment_created", { threadId: "t1" }],
  ];

  it.each(events)(
    "%s reaches the project for a normal board",
    async (name, data) => {
      const other = watch("window-2");
      await publishEvent(name, {
        ...ids,
        ...data,
        whiteboardId: `board-${name}`,
      });
      await vi.waitFor(
        () => expect((other as FakeWs).send).toHaveBeenCalled(),
        { timeout: 500 },
      );
    },
  );

  it.each(events)(
    "%s never sends a private canvas's id",
    async (name, data) => {
      m.privateCanvas = true;
      const other = watch("window-2");
      await publishEvent(name, {
        ...ids,
        ...data,
        whiteboardId: `secret-${name}`,
      });
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(JSON.stringify(sent(other))).not.toContain("secret-");
    },
  );

  it("fails closed when the lookup fails", async () => {
    m.fail = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const other = watch("window-2");
    await publishEvent("whiteboard.updated", {
      ...ids,
      change: "locked",
      whiteboardId: "secret-board",
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(JSON.stringify(sent(other))).not.toContain("secret-board");
    error.mockRestore();
  });
});
