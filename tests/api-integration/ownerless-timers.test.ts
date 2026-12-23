import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { auditFilterConditions } from "../../apps/api/src/audit-log/controllers/list-audit-log";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db, { schema } from "../../apps/api/src/database";
import {
  auditLogTable,
  costingSettingsTable,
} from "../../apps/api/src/database/schema";
import { endOwnerlessTimers } from "../../apps/api/src/time-entry/ownerless-timers";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The start-up step for timers that accounts deleted by an older version left
// running. The rows are written as those versions left them.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let workspaceId: string;
let ownerId: string;
let taskId: string;
let projectId: string;

async function openEntry(
  values: Partial<typeof schema.timeEntryTable.$inferInsert> = {},
) {
  const [entry] = await db
    .insert(schema.timeEntryTable)
    .values({
      taskId,
      userId: null,
      startTime: new Date(Date.now() - 3 * DAY),
      duration: null,
      ...values,
    })
    .returning();
  if (!entry) throw new Error("no entry");
  return entry;
}

async function read(id: string) {
  const [entry] = await db
    .select()
    .from(schema.timeEntryTable)
    .where(eq(schema.timeEntryTable.id, id));
  return entry;
}

async function notes() {
  await settleAuditWrites();
  return db
    .select()
    .from(auditLogTable)
    .where(eq(auditLogTable.action, "time_entry.ended_without_owner"));
}

beforeEach(async () => {
  await resetTestDatabase();
  const owner = await createWorkspaceMember({ role: "owner" });
  workspaceId = owner.workspace.id;
  ownerId = owner.user.id;
  const { project } = await createProjectFixture({ workspaceId });
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: project.id,
      title: "Timed",
      status: "to-do",
      number: 7,
    })
    .returning();
  taskId = task?.id ?? "";
  projectId = project.id;
});

describe("timers of deleted accounts", () => {
  it("ends them at their start and says so once, leaving machines and people alone", async () => {
    const orphan = await openEntry({ description: "Deburring" });
    // Changed by someone else later on: that is no proof of work.
    await db
      .update(schema.timeEntryTable)
      .set({ billable: true })
      .where(eq(schema.timeEntryTable.id, orphan.id));
    const labour = await openEntry({ workKind: "labour" });
    const machine = await openEntry({ workKind: "machine" });
    const person = await openEntry({ userId: ownerId });
    const finished = await openEntry({
      endTime: new Date(Date.now() - 2 * DAY),
      duration: 86_400,
    });

    expect(await endOwnerlessTimers()).toEqual({ ended: 2, locked: 0 });

    for (const { id, startTime } of [orphan, labour]) {
      const ended = await read(id);
      expect(ended?.endTime).toEqual(startTime);
      expect(ended?.duration).toBe(0);
    }
    expect((await read(orphan.id))?.description).toBe("Deburring");
    expect((await read(machine.id))?.endTime).toBeNull();
    expect((await read(person.id))?.endTime).toBeNull();
    expect((await read(finished.id))?.duration).toBe(86_400);

    const written = await notes();
    expect(written).toHaveLength(2);
    const note = written.find(
      ({ metadata }) =>
        (metadata as { timeEntryId?: string }).timeEntryId === orphan.id,
    );
    expect(note).toMatchObject({
      workspaceId,
      actorType: "system",
      targetType: "task",
      targetId: taskId,
      metadata: { startedAt: orphan.startTime.toISOString() },
    });

    expect(await endOwnerlessTimers()).toEqual({ ended: 0, locked: 0 });
    expect(await notes()).toHaveLength(2);
  });

  it("keeps the note from people the project is hidden from", async () => {
    await openEntry();
    await endOwnerlessTimers();
    await settleAuditWrites();

    const seen = (hiddenProjectIds: string[]) =>
      db
        .select({ action: auditLogTable.action })
        .from(auditLogTable)
        .where(auditFilterConditions(workspaceId, { hiddenProjectIds }));

    expect(await seen(["another-project"])).toHaveLength(1);
    expect(await seen([projectId])).toHaveLength(0);
  });

  it("leaves a timer on a locked costing day as it is", async () => {
    const old = await openEntry({ startTime: new Date(Date.now() - 10 * DAY) });
    const recent = await openEntry({
      startTime: new Date(Date.now() - 2 * DAY),
    });
    await db.insert(costingSettingsTable).values({
      workspaceId,
      lockDate: new Date(Date.now() - 5 * DAY).toISOString().slice(0, 10),
    });

    expect(await endOwnerlessTimers()).toEqual({ ended: 1, locked: 1 });

    expect(await read(old.id)).toEqual(old);
    expect((await read(recent.id))?.endTime).toEqual(recent.startTime);
    expect(await notes()).toHaveLength(1);
  });

  it("ends each one once when two servers start together", async () => {
    await openEntry();
    await openEntry();

    const [first, second] = await Promise.all([
      endOwnerlessTimers(),
      endOwnerlessTimers(),
    ]);

    expect(first.ended + second.ended).toBe(2);
    expect(await notes()).toHaveLength(2);
  });
});
