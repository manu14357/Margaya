import { beforeEach, describe, expect, it, vi } from "vitest";

// Who hears RECORD_CHANGED and ITEMS_CHANGED: readers of the record type,
// minus those who can't see the record's project; item hints never carry a
// task id.

const handlers = new Map<string, (data: unknown) => Promise<void>>();
const sent: { userId: string; hint: Record<string, unknown> }[] = [];
const members = [
  { userId: "u-admin", role: "admin" },
  { userId: "u-member", role: "member" },
  { userId: "u-outside", role: "member" },
];
let recordProjectId: string | null = null;
let recordExists = true;

vi.mock("../../../apps/api/src/database", () => {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: async () => members,
  };
  return { default: chain };
});

vi.mock("../../../apps/api/src/events", () => ({
  subscribeToEvent: async (
    name: string,
    handler: (data: unknown) => Promise<void>,
  ) => {
    handlers.set(name, handler);
  },
}));

vi.mock("../../../apps/api/src/ws", () => ({
  broadcastToUser: (userId: string, hint: Record<string, unknown>) => {
    sent.push({ userId, hint });
  },
}));

vi.mock("../../../apps/api/src/utils/require-workspace-permission", () => ({
  customRoleStatements: async () => null,
  builtInRoleStatements: (role: string) =>
    role === "admin" || role === "member"
      ? { quality_issue: ["read"], item: ["read"] }
      : null,
}));

vi.mock("../../../apps/api/src/project/visibility", () => ({
  usersWhoCanSeeProject: async (_projectId: string, ids: string[]) =>
    new Set(ids.filter((id) => id !== "u-outside")),
}));

vi.mock("../../../apps/api/src/app-record/registry", () => ({
  getAppRecordType: (type: string) =>
    type === "quality_issue"
      ? {
          permissions: { read: { quality_issue: ["read"] } },
          load: async (_workspaceId: string, ids: readonly string[]) =>
            new Map(
              recordExists
                ? ids.map((id) => [
                    id,
                    { id, title: "NCR", projectId: recordProjectId },
                  ])
                : [],
            ),
        }
      : undefined,
}));

await import("../../../apps/api/src/record-file/subscribers");
await import("../../../apps/api/src/item/subscribers");

beforeEach(() => {
  sent.length = 0;
  recordProjectId = null;
  recordExists = true;
});

const recordEvent = {
  workspaceId: "ws1",
  recordType: "quality_issue",
  recordId: "qi1",
};

describe("RECORD_CHANGED recipients", () => {
  it("goes to every reader of a record without a project", async () => {
    await handlers.get("record.comment_added")?.(recordEvent);
    expect(sent.map((entry) => entry.userId).sort()).toEqual([
      "u-admin",
      "u-member",
      "u-outside",
    ]);
    expect(sent[0]?.hint).toEqual({
      type: "RECORD_CHANGED",
      ...recordEvent,
      part: "comments",
    });
  });

  it("skips readers who can't see the record's project", async () => {
    recordProjectId = "p-restricted";
    await handlers.get("record.file_added")?.(recordEvent);
    expect(sent.map((entry) => entry.userId).sort()).toEqual([
      "u-admin",
      "u-member",
    ]);
  });

  it("sends nothing for a record that no longer loads", async () => {
    recordExists = false;
    await handlers.get("record.fields_updated")?.(recordEvent);
    expect(sent).toEqual([]);
  });
});

describe("ITEMS_CHANGED", () => {
  it("never carries the task id of a task's item links", async () => {
    await handlers.get("item.task_items_changed")?.({
      workspaceId: "ws1",
      projectId: "p-restricted",
      taskId: "t1",
      added: ["it1"],
      removed: [],
    });
    expect(sent.length).toBeGreaterThan(0);
    for (const entry of sent) {
      expect(entry.hint).toEqual({ type: "ITEMS_CHANGED", workspaceId: "ws1" });
    }
  });
});
