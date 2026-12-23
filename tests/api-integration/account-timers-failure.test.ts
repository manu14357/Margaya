import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import stopTimeEntry from "../../apps/api/src/time-entry/controllers/stop-time-entry";
import { stopTimersOfAccount } from "../../apps/api/src/time-entry/removed-member";
import deleteAccountData from "../../apps/api/src/user/controllers/delete-account-data";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import { expectRunning, expectStopped, startTimer } from "./helpers/timers";

// One timer that can't be stopped must not keep the others running.

vi.mock(
  "../../apps/api/src/time-entry/controllers/stop-time-entry",
  async (load) => {
    const actual =
      await load<
        typeof import("../../apps/api/src/time-entry/controllers/stop-time-entry")
      >();
    return { default: vi.fn(actual.default) };
  },
);

let workspaceId: string;
let userId: string;
let timers: string[];

beforeEach(async () => {
  vi.mocked(stopTimeEntry).mockClear();
  await resetTestDatabase();
  const host = await createWorkspaceMember({ role: "owner" });
  const leaving = await createWorkspaceMember({ role: "owner" });
  await db
    .delete(schema.workspaceTable)
    .where(eq(schema.workspaceTable.id, leaving.workspace.id));
  workspaceId = host.workspace.id;
  userId = leaving.user.id;
  await db.insert(schema.workspaceUserTable).values({
    workspaceId,
    userId,
    role: "member",
    joinedAt: new Date(),
  });
  timers = [
    await startTimer(workspaceId, userId),
    await startTimer(workspaceId, userId),
    await startTimer(workspaceId, userId),
  ];
});

/** The first `count` stops fail; returns which timers those were. */
function failFirst(count: number) {
  for (let index = 0; index < count; index += 1) {
    vi.mocked(stopTimeEntry).mockRejectedValueOnce(new Error(`no ${index}`));
  }
  return () =>
    vi
      .mocked(stopTimeEntry)
      .mock.calls.slice(0, count)
      .map(([{ timeEntryId }]) => timeEntryId);
}

describe("a timer that can't be stopped", () => {
  it("doesn't keep the others running, and refuses the account deletion", async () => {
    const failed = failFirst(1);

    await expect(deleteAccountData(userId)).rejects.toThrow("no 0");

    for (const id of timers) {
      if (failed().includes(id)) await expectRunning(id);
      else await expectStopped(id);
    }
    const membership = and(
      eq(schema.workspaceUserTable.userId, userId),
      eq(schema.workspaceUserTable.workspaceId, workspaceId),
    );
    expect(
      await db.select().from(schema.workspaceUserTable).where(membership),
    ).toHaveLength(1);

    // Trying again finishes both.
    await deleteAccountData(userId);
    for (const id of timers) await expectStopped(id);
    expect(
      await db.select().from(schema.workspaceUserTable).where(membership),
    ).toHaveLength(0);
  });

  it("reports every failure at once", async () => {
    failFirst(2);

    await expect(stopTimersOfAccount(userId)).rejects.toMatchObject({
      errors: [new Error("no 0"), new Error("no 1")],
    });
  });
});
