import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Audiences come from the database; the test pins them.
const audience = vi.hoisted(() => ({
  members: new Map<string, string[]>(),
  collectionOwners: [] as { ownerId: string }[],
}));

vi.mock("../../../apps/api/src/ws/audience", () => ({
  workspaceMemberIds: async (workspaceId: string) =>
    audience.members.get(workspaceId) ?? [],
  coMemberIds: async (userId: string) => [userId],
  entityReferenceHolders: async () => [],
}));

// Only the collection owners query reaches the database here.
vi.mock("../../../apps/api/src/database", () => ({
  default: {
    selectDistinct: () => ({
      from: () => ({ where: async () => audience.collectionOwners }),
    }),
  },
}));

import { eventContext, publishEvent } from "../../../apps/api/src/events";
import {
  addUserConnection,
  initializeWebSocketAdapter,
  removeUserConnection,
  shutdownWebSocketAdapter,
} from "../../../apps/api/src/ws/index";
import "../../../apps/api/src/page-tag/subscribers";
import "../../../apps/api/src/page-collection/subscribers";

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

const sockets = new Map<string, unknown>();
const connections: [string, ReturnType<typeof addUserConnection>][] = [];

function connectUsers(...userIds: string[]) {
  for (const userId of userIds) {
    const ws = makeFakeWs();
    sockets.set(userId, ws);
    connections.push([userId, addUserConnection(userId, ws)]);
  }
}

const received = (userId: string) =>
  (sockets.get(userId) as FakeWs).send.mock.calls.map((call) =>
    JSON.parse(call[0]),
  );

async function publishAs(initiatorId: string, name: string, data: object) {
  await eventContext.run({ initiatorId }, () =>
    publishEvent(name, data, { waitForHandlers: true }),
  );
}

beforeEach(async () => {
  delete process.env.REDIS_URL;
  await initializeWebSocketAdapter();
  audience.members.set("ws-1", ["alice", "bob"]);
  audience.collectionOwners = [];
});

afterEach(async () => {
  for (const [userId, conn] of connections.splice(0)) {
    removeUserConnection(userId, conn);
  }
  sockets.clear();
  await shutdownWebSocketAdapter();
});

describe("page tag hints", () => {
  it("send PAGE_TAGS_UPDATED to every member, with ids only", async () => {
    connectUsers("alice", "bob", "outsider");
    await publishAs("alice:win-1", "page_tag.changed", {
      workspaceId: "ws-1",
      tagId: "tag-1",
      action: "updated",
      userId: "alice",
    });
    const hint = { type: "PAGE_TAGS_UPDATED", workspaceId: "ws-1" };
    expect(received("alice")).toEqual([hint]);
    expect(received("bob")).toEqual([hint]);
    expect(received("outsider")).toEqual([]);
  });
});

describe("page collection hints", () => {
  it("reach only the collection's owner when it changes", async () => {
    connectUsers("alice", "bob");
    await publishAs("alice:win-1", "page_collection.changed", {
      workspaceId: "ws-1",
      collectionId: "col-1",
      userId: "alice",
      action: "created",
    });
    expect(received("alice")).toEqual([
      { type: "PAGE_COLLECTIONS_UPDATED", workspaceId: "ws-1" },
    ]);
    expect(received("bob")).toEqual([]);
  });

  it("reach collection owners in the workspace when a page changes", async () => {
    connectUsers("alice", "bob", "carol");
    audience.collectionOwners = [{ ownerId: "bob" }, { ownerId: "carol" }];
    await publishAs("alice:win-1", "page.updated", {
      pageId: "page-1",
      projectId: "project-1",
      workspaceId: "ws-1",
      userId: "alice",
      changed: ["tags"],
    });
    const hint = { type: "PAGE_COLLECTIONS_UPDATED", workspaceId: "ws-1" };
    // The hint names no page or project.
    expect(received("bob")).toEqual([hint]);
    expect(received("carol")).toEqual([hint]);
    expect(received("alice")).toEqual([]);
  });

  it("ignores page events without a workspace", async () => {
    connectUsers("bob");
    audience.collectionOwners = [{ ownerId: "bob" }];
    await publishAs("alice:win-1", "page.created", { pageId: "page-1" });
    expect(received("bob")).toEqual([]);
  });
});
