import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eventContext, publishEvent } from "../../../apps/api/src/events";
import {
  addConnection,
  initializeWebSocketAdapter,
  removeConnection,
  shutdownWebSocketAdapter,
} from "../../../apps/api/src/ws/index";

// The private-canvas check (ws/index.ts) asks the database whether a board
// is a private page's canvas; here no board is.
vi.mock("../../../apps/api/src/database", () => {
  const chain: Record<string, unknown> = {};
  for (const name of ["select", "from", "where", "innerJoin", "leftJoin"]) {
    chain[name] = () => chain;
  }
  chain.limit = async () => [];
  return { default: chain };
});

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

describe("comment thread hints on the project socket", () => {
  let connections: Array<[string, ReturnType<typeof addConnection>]> = [];

  beforeEach(async () => {
    delete process.env.REDIS_URL;
    await initializeWebSocketAdapter();
    connections = [];
  });

  afterEach(async () => {
    for (const [projectId, connection] of connections) {
      removeConnection(projectId, connection);
    }
    await shutdownWebSocketAdapter();
  });

  function watch(projectId: string, windowId: string) {
    const ws = makeFakeWs();
    connections.push([
      projectId,
      addConnection(projectId, ws, "user-2", windowId),
    ]);
    return ws;
  }

  it.each([
    ["page.comment_created", { pageId: "page-1" }],
    ["page.comment_thread_resolved", { pageId: "page-1" }],
    ["page.comment_reaction_changed", { pageId: "page-1" }],
    ["whiteboard.comment_created", { whiteboardId: "board-1" }],
    ["whiteboard.comment_thread_deleted", { whiteboardId: "board-1" }],
  ])("%s reaches other windows with ids only", async (eventName, ids) => {
    const initiator = watch("proj-c", "window-1");
    const other = watch("proj-c", "window-2");
    await eventContext.run({ initiatorId: "window-1" }, () =>
      publishEvent(eventName, {
        ...ids,
        projectId: "proj-c",
        workspaceId: "workspace-1",
        userId: "user-1",
        threadId: "thread-1",
        commentPreview: "Secret words",
      }),
    );
    await vi.waitFor(() => expect((other as FakeWs).send).toHaveBeenCalled(), {
      timeout: 300,
    });
    const messages = sent(other).filter(
      (message) => message.type === "COMMENT_THREADS_CHANGED",
    );
    expect(messages).toEqual([
      { type: "COMMENT_THREADS_CHANGED", projectId: "proj-c", ...ids },
    ]);
    expect(JSON.stringify(sent(other))).not.toContain("Secret");
    expect(
      sent(initiator).filter(
        (message) => message.type === "COMMENT_THREADS_CHANGED",
      ),
    ).toEqual([]);
  });
});
