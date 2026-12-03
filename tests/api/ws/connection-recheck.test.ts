import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Open project and user sockets are read again when a session or key ends,
// and on a timer. What counts as ended, and who may still see a project, is
// decided elsewhere (ws/credentials.ts, project/visibility.ts): both are
// stubbed here, so these tests cover which sockets close, with what, and
// when nothing is read at all.

type Credential = { sessionId: string | null; apiKeyId: string | null };
type Check = (credential?: Credential) => boolean;

const ended = new Set<string>();
const checkAgainstEnded = async (_open: unknown[]): Promise<Check> => {
  return (credential) =>
    Boolean(credential) &&
    !ended.has(credential?.apiKeyId ?? credential?.sessionId ?? "");
};
const liveCredentialCheck = vi.fn(checkAgainstEnded);
const mayStayConnected = vi.fn(
  async (_userId: string, _projectId: string) => true,
);

vi.mock("../../../apps/api/src/ws/credentials", async (original) => ({
  ...(await original<typeof import("../../../apps/api/src/ws/credentials")>()),
  liveCredentialCheck: (open: unknown[]) => liveCredentialCheck(open),
}));
vi.mock("../../../apps/api/src/project/visibility", () => ({
  mayStayConnected: (userId: string, projectId: string) =>
    mayStayConnected(userId, projectId),
}));

import { publishEvent } from "../../../apps/api/src/events";
import {
  ACCESS_RECHECK_ROUNDS,
  addConnection,
  addUserConnection,
  broadcastToUser,
  CREDENTIAL_RECHECK_MS,
  initializeWebSocketAdapter,
  localConnectionCounts,
  recheckConnections,
  shutdownWebSocketAdapter,
  startConnectionRechecks,
} from "../../../apps/api/src/ws/index";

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
const apiKey = (userId: string, apiKeyId: string) => ({
  userId,
  sessionId: null,
  apiKeyId,
});

function sessionsEnded(userId: string) {
  return publishEvent("user.sessions_ended", { userId });
}

beforeEach(async () => {
  delete process.env.REDIS_URL;
  ended.clear();
  liveCredentialCheck.mockReset().mockImplementation(checkAgainstEnded);
  mayStayConnected.mockReset().mockResolvedValue(true);
  await initializeWebSocketAdapter();
});

afterEach(async () => {
  vi.useRealTimers();
  // Whatever a test left open is dropped, so the registries start empty.
  liveCredentialCheck.mockReset().mockResolvedValue(() => false);
  await recheckConnections();
  await shutdownWebSocketAdapter();
});

describe("when someone's sessions end", () => {
  it("closes the sockets of the ended session and leaves the rest alone", async () => {
    const signedOut = makeFakeWs();
    const signedOutBoard = makeFakeWs();
    const otherDevice = makeFakeWs();
    const otherDeviceBoard = makeFakeWs();
    const someoneElse = makeFakeWs();
    addUserConnection("ana", signedOut, session("ana", "s-old"));
    addConnection("proj", signedOutBoard, "ana", "w1", session("ana", "s-old"));
    addUserConnection("ana", otherDevice, session("ana", "s-new"));
    addConnection(
      "proj",
      otherDeviceBoard,
      "ana",
      "w2",
      session("ana", "s-new"),
    );
    addUserConnection("ben", someoneElse, session("ben", "s-ben"));

    ended.add("s-old");
    await sessionsEnded("ana");

    await vi.waitFor(() => expect(closeOf(signedOut)).toHaveBeenCalled());
    // The code asks the client to read its session again; the reason says
    // nothing about what ended.
    expect(closeOf(signedOut)).toHaveBeenCalledWith(4401, "Unauthorized");
    expect(closeOf(signedOutBoard)).toHaveBeenCalledWith(4401, "Unauthorized");
    for (const ws of [otherDevice, otherDeviceBoard, someoneElse]) {
      expect(closeOf(ws)).not.toHaveBeenCalled();
      // The re-check itself is never sent to a socket.
      expect(sendOf(ws)).not.toHaveBeenCalled();
    }
    expect(localConnectionCounts()).toEqual({ project: 1, user: 2 });
  });

  it("stops hints to a closed socket and keeps them for the others", async () => {
    const signedOut = makeFakeWs();
    const otherDevice = makeFakeWs();
    addUserConnection("ana", signedOut, session("ana", "s-old"));
    addUserConnection("ana", otherDevice, session("ana", "s-new"));

    ended.add("s-old");
    await sessionsEnded("ana");
    await vi.waitFor(() => expect(closeOf(signedOut)).toHaveBeenCalled());

    broadcastToUser("ana", { type: "NOTIFICATION_CREATED" });
    expect(sendOf(signedOut)).not.toHaveBeenCalled();
    expect(sendOf(otherDevice)).toHaveBeenCalledTimes(1);
  });

  it("closes sockets opened with an API key that ended", async () => {
    const withKey = makeFakeWs();
    const withSession = makeFakeWs();
    addUserConnection("ana", withKey, apiKey("ana", "key-1"));
    addUserConnection("ana", withSession, session("ana", "s-1"));

    ended.add("key-1");
    await sessionsEnded("ana");

    await vi.waitFor(() =>
      expect(closeOf(withKey)).toHaveBeenCalledWith(4401, "Unauthorized"),
    );
    expect(closeOf(withSession)).not.toHaveBeenCalled();
  });

  it("only reads the credentials of that person's sockets", async () => {
    addUserConnection("ana", makeFakeWs(), session("ana", "s-ana"));
    addConnection("proj", makeFakeWs(), "ana", "w1", session("ana", "s-ana2"));
    addUserConnection("ben", makeFakeWs(), session("ben", "s-ben"));

    await sessionsEnded("ana");

    await vi.waitFor(() => expect(liveCredentialCheck).toHaveBeenCalled());
    expect(liveCredentialCheck).toHaveBeenCalledTimes(1);
    expect(liveCredentialCheck.mock.calls[0]?.[0]).toEqual([
      session("ana", "s-ana"),
      session("ana", "s-ana2"),
    ]);
  });

  it("reads nothing when the person has no socket on this instance", async () => {
    addUserConnection("ben", makeFakeWs(), session("ben", "s-ben"));

    await sessionsEnded("ana");
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(liveCredentialCheck).not.toHaveBeenCalled();
  });

  it("keeps the sockets when the credentials can't be read", async () => {
    const ws = makeFakeWs();
    addUserConnection("ana", ws, session("ana", "s-1"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    liveCredentialCheck.mockRejectedValueOnce(new Error("database down"));

    await sessionsEnded("ana");
    await vi.waitFor(() => expect(error).toHaveBeenCalled());

    expect(closeOf(ws)).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("the periodic re-check", () => {
  it("closes every socket whose session or key ended, in one read", async () => {
    const expired = makeFakeWs();
    const revokedKey = makeFakeWs();
    const fine = makeFakeWs();
    addUserConnection("ana", expired, session("ana", "s-expired"));
    addConnection("proj", revokedKey, "ben", "w1", apiKey("ben", "key-gone"));
    addUserConnection("cal", fine, session("cal", "s-cal"));
    ended.add("s-expired").add("key-gone");

    await recheckConnections();

    expect(liveCredentialCheck).toHaveBeenCalledTimes(1);
    expect(closeOf(expired)).toHaveBeenCalledWith(4401, "Unauthorized");
    expect(closeOf(revokedKey)).toHaveBeenCalledWith(4401, "Unauthorized");
    expect(closeOf(fine)).not.toHaveBeenCalled();
  });

  it("closes a socket that carries no credential", async () => {
    const ws = makeFakeWs();
    addUserConnection("ana", ws);

    await recheckConnections();

    expect(closeOf(ws)).toHaveBeenCalledWith(4401, "Unauthorized");
  });

  it("reads nothing while no socket is open", async () => {
    for (let round = 0; round < ACCESS_RECHECK_ROUNDS; round += 1) {
      await recheckConnections();
    }
    expect(liveCredentialCheck).not.toHaveBeenCalled();
    expect(mayStayConnected).not.toHaveBeenCalled();
  });

  it("re-reads project access every fifth round and closes with the project code", async () => {
    const removed = makeFakeWs();
    const member = makeFakeWs();
    const sameUserTwice = makeFakeWs();
    addConnection("proj", removed, "ana", "w1", session("ana", "s-ana"));
    addConnection("proj", sameUserTwice, "ana", "w2", session("ana", "s-ana"));
    addConnection("proj", member, "ben", "w3", session("ben", "s-ben"));
    mayStayConnected.mockImplementation(async (userId) => userId !== "ana");

    for (let round = 1; round < ACCESS_RECHECK_ROUNDS; round += 1) {
      await recheckConnections();
    }
    expect(mayStayConnected).not.toHaveBeenCalled();
    expect(closeOf(removed)).not.toHaveBeenCalled();

    await recheckConnections();

    // One lookup per person and project, however many windows they have.
    expect(mayStayConnected).toHaveBeenCalledTimes(2);
    expect(closeOf(removed)).toHaveBeenCalledWith(
      4404,
      "Project access revoked",
    );
    expect(closeOf(sameUserTwice)).toHaveBeenCalledWith(
      4404,
      "Project access revoked",
    );
    expect(closeOf(member)).not.toHaveBeenCalled();
  });

  it("drops nobody when the database is out of reach", async () => {
    const board = makeFakeWs();
    const user = makeFakeWs();
    addConnection("proj", board, "ana", "w1", session("ana", "s-ana"));
    addUserConnection("ana", user, session("ana", "s-ana"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    liveCredentialCheck.mockRejectedValueOnce(new Error("database down"));
    await expect(recheckConnections()).resolves.toBeUndefined();

    mayStayConnected.mockRejectedValue(new Error("database down"));
    for (let round = 1; round < ACCESS_RECHECK_ROUNDS; round += 1) {
      await recheckConnections();
    }

    expect(mayStayConnected).toHaveBeenCalled();
    expect(closeOf(board)).not.toHaveBeenCalled();
    expect(closeOf(user)).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("runs once a minute after it is started and stops at shutdown", async () => {
    vi.useFakeTimers();
    const ws = makeFakeWs();
    addUserConnection("ana", ws, session("ana", "s-1"));
    startConnectionRechecks();
    startConnectionRechecks();

    await vi.advanceTimersByTimeAsync(CREDENTIAL_RECHECK_MS - 1);
    expect(liveCredentialCheck).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(liveCredentialCheck).toHaveBeenCalledTimes(1);
    expect(closeOf(ws)).not.toHaveBeenCalled();

    ended.add("s-1");
    await vi.advanceTimersByTimeAsync(CREDENTIAL_RECHECK_MS);
    expect(closeOf(ws)).toHaveBeenCalledWith(4401, "Unauthorized");

    await shutdownWebSocketAdapter();
    addUserConnection("ana", makeFakeWs(), session("ana", "s-2"));
    liveCredentialCheck.mockClear();
    await vi.advanceTimersByTimeAsync(CREDENTIAL_RECHECK_MS * 3);
    expect(liveCredentialCheck).not.toHaveBeenCalled();
    await initializeWebSocketAdapter();
  });
});

describe("an access change on a project", () => {
  it("still fails closed when the lookup fails", async () => {
    const ws = makeFakeWs();
    addConnection("proj", ws, "ana", "w1", session("ana", "s-ana"));
    mayStayConnected.mockRejectedValue(new Error("database down"));

    await publishEvent("project.access_changed", {
      projectId: "proj",
      workspaceId: "ws-1",
      action: "member_removed",
      memberUserId: "ana",
    });

    await vi.waitFor(() =>
      expect(closeOf(ws)).toHaveBeenCalledWith(4404, "Project access revoked"),
    );
  });
});
