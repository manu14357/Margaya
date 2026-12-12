import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Record and settings hints ride the user channel. With several API
// instances they cross Redis: the instance that made the change publishes one
// message per reader, and the instance holding the reader's socket delivers
// it, with the record type and id intact and nothing else.

const publish = vi.fn();
const listeners: Array<(p: string, c: string, d: string) => void> = [];
const subscriber = {
  psubscribe: vi.fn().mockResolvedValue(undefined),
  punsubscribe: vi.fn().mockResolvedValue(undefined),
  on: vi.fn((event: string, fn: (p: string, c: string, d: string) => void) => {
    if (event === "pmessage") listeners.push(fn);
  }),
  off: vi.fn(
    (_event: string, fn: (p: string, c: string, d: string) => void) => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    },
  ),
};

vi.mock("../../../apps/api/src/redis", () => ({
  isRedisConfigured: () => true,
  getRedisPub: () => ({ publish }),
  getRedisSub: () => subscriber,
  closeRedis: vi.fn().mockResolvedValue(undefined),
}));

const audience = vi.hoisted(() => ({
  readers: ["remote-reader"] as string[],
}));
vi.mock("../../../apps/api/src/utils/member-ids-with", () => ({
  memberIdsWith: async () => audience.readers,
}));
vi.mock("../../../apps/api/src/project/visibility", async (original) => ({
  ...(await original<object>()),
  usersWhoCanSeeProject: async (_projectId: string, ids: string[]) =>
    new Set(ids.filter((id) => id !== "hidden-reader")),
}));

import {
  addUserConnection,
  initializeWebSocketAdapter,
  removeUserConnection,
  shutdownWebSocketAdapter,
} from "../../../apps/api/src/ws/index";
import {
  clearRecordHints,
  flushRecordHints,
  hintRecordReaders,
} from "../../../apps/api/src/ws/record-hints";

const USER_PATTERN = "margaya:ws-user:*:broadcast";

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

const sent = (ws: unknown) =>
  (ws as { send: ReturnType<typeof vi.fn> }).send.mock.calls.map((call) =>
    JSON.parse(call[0] as string),
  );

/** What another instance publishes, as this one receives it. */
function arrive(channel: string, data: string) {
  for (const fn of [...listeners]) fn(USER_PATTERN, channel, data);
}

describe("record hints over Redis", () => {
  beforeEach(async () => {
    publish.mockReset().mockResolvedValue(1);
    listeners.length = 0;
    audience.readers = ["remote-reader"];
    clearRecordHints();
    await initializeWebSocketAdapter();
  });

  afterEach(async () => {
    clearRecordHints();
    await shutdownWebSocketAdapter();
  });

  it("publishes one message per reader, with the record's type and id only", async () => {
    await hintRecordReaders(
      {
        workspaceId: "ws-1",
        type: "PRODUCTION_CHANGED",
        recordType: "work_order",
        recordId: "wo-1",
        projectId: "p-1",
      },
      { work_order: ["read"] },
    );

    expect(publish).toHaveBeenCalledTimes(1);
    const [channel, data] = publish.mock.calls[0] as [string, string];
    expect(channel).toBe("margaya:ws-user:remote-reader:broadcast");
    expect(JSON.parse(data).message).toEqual({
      type: "PRODUCTION_CHANGED",
      workspaceId: "ws-1",
      recordType: "work_order",
      recordId: "wo-1",
    });
  });

  it("never reaches a reader who can't see the record's project", async () => {
    audience.readers = ["remote-reader", "hidden-reader"];
    await hintRecordReaders(
      {
        workspaceId: "ws-1",
        type: "MAINTENANCE_CHANGED",
        recordType: "maintenance_order",
        recordId: "mo-1",
        projectId: "p-restricted",
      },
      { maintenance: ["read"] },
    );
    const channels = publish.mock.calls.map(([channel]) => channel);
    expect(channels).toEqual(["margaya:ws-user:remote-reader:broadcast"]);
  });

  it("delivers a hint published by another instance to the local socket", async () => {
    const ws = makeFakeWs();
    const conn = addUserConnection("local-reader", ws);
    for (const message of [
      {
        type: "STOCK_CHANGED",
        workspaceId: "ws-1",
        recordType: "stock",
        recordId: "i-1",
      },
      {
        type: "WORKSPACE_ROLES_UPDATED",
        workspaceId: "ws-1",
        recordType: "role",
      },
      { type: "WORKSPACE_APPS_UPDATED", workspaceId: "ws-1" },
    ]) {
      arrive(
        "margaya:ws-user:local-reader:broadcast",
        JSON.stringify({
          userId: "local-reader",
          message,
          origin: "another-instance",
        }),
      );
    }
    expect(sent(ws)).toEqual([
      {
        type: "STOCK_CHANGED",
        workspaceId: "ws-1",
        recordType: "stock",
        recordId: "i-1",
      },
      {
        type: "WORKSPACE_ROLES_UPDATED",
        workspaceId: "ws-1",
        recordType: "role",
      },
      { type: "WORKSPACE_APPS_UPDATED", workspaceId: "ws-1" },
    ]);
    removeUserConnection("local-reader", conn);
  });

  it("coalesces a burst into one trailing message per reader across instances", async () => {
    for (let n = 0; n < 50; n += 1) {
      await hintRecordReaders(
        {
          workspaceId: "ws-1",
          type: "PURCHASING_CHANGED",
          recordType: "purchase_order",
          recordId: `po-${n}`,
        },
        { purchase_order: ["read"] },
      );
    }
    flushRecordHints();
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    const messages = publish.mock.calls.map(
      ([, data]) => JSON.parse(data as string).message,
    );
    expect(messages).toEqual([
      {
        type: "PURCHASING_CHANGED",
        workspaceId: "ws-1",
        recordType: "purchase_order",
        recordId: "po-0",
      },
      // Many orders: the type stays, the id goes.
      {
        type: "PURCHASING_CHANGED",
        workspaceId: "ws-1",
        recordType: "purchase_order",
      },
    ]);
  });
});
