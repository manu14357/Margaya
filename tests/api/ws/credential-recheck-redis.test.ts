import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// With several API instances, the one that ends a session is usually not
// the one holding the socket. The re-check crosses Redis on the user channel
// and every instance answers it for its own connections.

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

type Credential = { sessionId: string | null; apiKeyId: string | null };

const ended = new Set<string>();
const liveCredentialCheck = vi.fn(async (_open: unknown[]) => {
  return (credential?: Credential) =>
    Boolean(credential) && !ended.has(credential?.sessionId ?? "");
});

vi.mock("../../../apps/api/src/ws/credentials", async (original) => ({
  ...(await original<typeof import("../../../apps/api/src/ws/credentials")>()),
  liveCredentialCheck: (open: unknown[]) => liveCredentialCheck(open),
}));

import { publishEvent } from "../../../apps/api/src/events";
import {
  addConnection,
  addUserConnection,
  initializeWebSocketAdapter,
  removeConnection,
  removeUserConnection,
  shutdownWebSocketAdapter,
} from "../../../apps/api/src/ws/index";

const USER_PATTERN = "margaya:ws-user:*:broadcast";

type FakeWs = {
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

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

const closeOf = (ws: unknown) => (ws as FakeWs).close;
const sendOf = (ws: unknown) => (ws as FakeWs).send;

const session = (userId: string, sessionId: string) => ({
  userId,
  sessionId,
  apiKeyId: null,
});

function emitFromRedis(payload: unknown, channelUserId: string) {
  const data = JSON.stringify(payload);
  for (const fn of [...listeners]) {
    fn(USER_PATTERN, `margaya:ws-user:${channelUserId}:broadcast`, data);
  }
}

beforeEach(async () => {
  publish.mockReset().mockResolvedValue(1);
  listeners.length = 0;
  ended.clear();
  liveCredentialCheck.mockClear();
  await initializeWebSocketAdapter();
});

afterEach(async () => {
  await shutdownWebSocketAdapter();
});

describe("ended sessions with several API instances", () => {
  it("tells the other instances, with nothing but the user id", async () => {
    await publishEvent("user.sessions_ended", { userId: "ana" });

    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    const [channel, data] = publish.mock.calls[0] ?? [];
    expect(channel).toBe("margaya:ws-user:ana:broadcast");
    expect(JSON.parse(data)).toEqual({
      userId: "ana",
      message: { type: "CREDENTIAL_RECHECK" },
      origin: expect.any(String),
    });
  });

  it("closes the sockets it holds when another instance ended the session", async () => {
    const signedOut = makeFakeWs();
    const signedOutBoard = makeFakeWs();
    const otherDevice = makeFakeWs();
    const someoneElse = makeFakeWs();
    addUserConnection("ana", signedOut, session("ana", "s-old"));
    addConnection("proj", signedOutBoard, "ana", "w1", session("ana", "s-old"));
    const kept = addUserConnection("ana", otherDevice, session("ana", "s-new"));
    const other = addUserConnection(
      "ben",
      someoneElse,
      session("ben", "s-ben"),
    );
    ended.add("s-old");

    emitFromRedis(
      {
        userId: "ana",
        message: { type: "CREDENTIAL_RECHECK" },
        origin: "another-instance",
      },
      "ana",
    );

    await vi.waitFor(() =>
      expect(closeOf(signedOut)).toHaveBeenCalledWith(4401, "Unauthorized"),
    );
    expect(closeOf(signedOutBoard)).toHaveBeenCalledWith(4401, "Unauthorized");
    for (const ws of [otherDevice, someoneElse]) {
      expect(closeOf(ws)).not.toHaveBeenCalled();
    }
    // The message is for instances: no socket ever receives it.
    for (const ws of [signedOut, signedOutBoard, otherDevice, someoneElse]) {
      expect(sendOf(ws)).not.toHaveBeenCalled();
    }

    removeUserConnection("ana", kept);
    removeUserConnection("ben", other);
  });

  it("answers its own message once, not again when Redis echoes it", async () => {
    const ws = makeFakeWs();
    const conn = addConnection("proj", ws, "ana", "w1", session("ana", "s-1"));

    await publishEvent("user.sessions_ended", { userId: "ana" });
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(liveCredentialCheck).toHaveBeenCalledTimes(1),
    );

    emitFromRedis(JSON.parse(publish.mock.calls[0]?.[1]), "ana");
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(liveCredentialCheck).toHaveBeenCalledTimes(1);
    expect(sendOf(ws)).not.toHaveBeenCalled();
    removeConnection("proj", conn);
  });

  it("still checks its own sockets when Redis is down", async () => {
    publish.mockRejectedValue(new Error("redis is down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const ws = makeFakeWs();
    addUserConnection("ana", ws, session("ana", "s-old"));
    ended.add("s-old");

    await publishEvent("user.sessions_ended", { userId: "ana" });

    await vi.waitFor(() =>
      expect(closeOf(ws)).toHaveBeenCalledWith(4401, "Unauthorized"),
    );
    error.mockRestore();
  });

  it("keeps the sockets when an instance can't read the credentials", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const ws = makeFakeWs();
    const conn = addUserConnection("ana", ws, session("ana", "s-1"));
    liveCredentialCheck.mockRejectedValueOnce(new Error("database down"));

    emitFromRedis(
      {
        userId: "ana",
        message: { type: "CREDENTIAL_RECHECK" },
        origin: "another-instance",
      },
      "ana",
    );

    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    expect(closeOf(ws)).not.toHaveBeenCalled();
    error.mockRestore();
    removeUserConnection("ana", conn);
  });
});
