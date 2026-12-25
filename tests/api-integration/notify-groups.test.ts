import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  maintenanceOrderTable,
  notificationTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { publishEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { notifyGroupRecipients } from "../../apps/api/src/notify-group/service";
import { createGroup } from "../../apps/api/src/workspace-group/service";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Notification groups: module settings name workspace groups that hear of a
// module event; only people who may read the record are told.

type User = typeof schema.userTable.$inferSelect;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const guest = await addWorkspaceMember(workspace.id, "guest");
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "production",
    enabled: true,
    enabledBy: owner.id,
  });
  const group = await createGroup({
    workspaceId: workspace.id,
    userId: owner.id,
    name: "Planners",
    memberIds: [owner.id, member.id, guest.id],
  });
  const { app } = createApp();
  const base = `/api/workspace/${workspace.id}/notify-groups`;
  const call = async (as: User, method: string, path = "", body?: unknown) => {
    mockAuthenticatedSession(as);
    return app.request(`${base}${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  return { owner, member, guest, workspace, group, call };
}

describe("notification group settings", () => {
  it("lists the topics, saves groups, and refuses members", async () => {
    const s = await scene();
    const list = await s.call(s.owner, "GET");
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      topics: { topic: string; appEnabled: boolean; groups: unknown[] }[];
    };
    expect(body.topics.map((one) => one.topic)).toEqual([
      "calibration_due",
      "maintenance_order",
      "work_order_completed",
    ]);
    expect(
      body.topics.find((one) => one.topic === "work_order_completed")
        ?.appEnabled,
    ).toBe(true);

    const saved = await s.call(s.owner, "PUT", "/work_order_completed", {
      groupIds: [s.group.id],
    });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { groups: unknown[] }).groups).toEqual([
      { id: s.group.id, name: "Planners" },
    ]);

    expect((await s.call(s.member, "GET")).status).toBe(403);
    expect(
      (
        await s.call(s.member, "PUT", "/work_order_completed", {
          groupIds: [],
        })
      ).status,
    ).toBe(403);
    expect(
      (await s.call(s.owner, "PUT", "/nothing", { groupIds: [] })).status,
    ).toBe(400);
  });

  it("refuses a group of another workspace", async () => {
    const s = await scene();
    const other = await createWorkspaceMember({ role: "owner" });
    const foreign = await createGroup({
      workspaceId: other.workspace.id,
      userId: other.user.id,
      name: "Theirs",
      memberIds: [other.user.id],
    });
    const res = await s.call(s.owner, "PUT", "/calibration_due", {
      groupIds: [foreign.id],
    });
    expect(res.status).toBe(400);
  });
});

describe("who is told", () => {
  it("tells readers in the groups, never the actor, and nobody while the app is off", async () => {
    const s = await scene();
    await s.call(s.owner, "PUT", "/work_order_completed", {
      groupIds: [s.group.id],
    });
    // The guest can't read work orders; the owner did it.
    expect(
      await notifyGroupRecipients(s.workspace.id, "work_order_completed", [
        s.owner.id,
      ]),
    ).toEqual([s.member.id]);
    // No groups for this topic yet.
    expect(
      await notifyGroupRecipients(s.workspace.id, "maintenance_order"),
    ).toEqual([]);

    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Make 20 brackets",
        status: "done",
        columnId: columns.todo.id,
        number: 1,
      })
      .returning();
    await publishEvent(
      "work_order.completed",
      {
        workspaceId: s.workspace.id,
        projectId: project.id,
        taskId: task?.id,
        userId: s.owner.id,
        workOrder: { id: "wo-1", number: "WO-0001", status: "completed" },
      },
      { waitForHandlers: true },
    );
    const notices = await db
      .select()
      .from(notificationTable)
      .where(eq(notificationTable.type, "work_order_completed"));
    expect(notices.map((notice) => notice.userId)).toEqual([s.member.id]);
    expect(notices[0]?.eventData).toMatchObject({
      workOrderId: "wo-1",
      workOrderNumber: "WO-0001",
    });

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, s.workspace.id));
    expect(
      await notifyGroupRecipients(s.workspace.id, "work_order_completed"),
    ).toEqual([]);
  });

  it("tells who manages maintenance of a floor report while no group is chosen", async () => {
    const s = await scene();
    const admin = await addWorkspaceMember(s.workspace.id, "admin");
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspace.id,
      appKey: "maintenance",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const raise = async (number: number, fromFloor: boolean) => {
      const [task] = await db
        .insert(schema.taskTable)
        .values({
          projectId: project.id,
          title: "Beam lost",
          status: "to-do",
          columnId: columns.todo.id,
          number,
        })
        .returning();
      const [order] = await db
        .insert(maintenanceOrderTable)
        .values({
          workspaceId: s.workspace.id,
          number: `MO-${number}`,
          taskId: task?.id ?? "",
          fromFloor,
        })
        .returning();
      await publishEvent(
        "maintenance.order_created",
        {
          workspaceId: s.workspace.id,
          projectId: project.id,
          taskId: task?.id,
          orderId: order?.id,
          userId: s.member.id,
          impact: "down",
        },
        { waitForHandlers: true },
      );
    };
    const told = async () =>
      (
        await db
          .select({ userId: notificationTable.userId })
          .from(notificationTable)
          .where(eq(notificationTable.type, "maintenance_order_created"))
      )
        .map((row) => row.userId)
        .sort();

    // An order raised in the office is seen in the list, as before.
    await raise(1, false);
    expect(await told()).toEqual([]);
    await raise(2, true);
    expect(await told()).toEqual([admin.id, s.owner.id].sort());

    // Chosen groups decide alone.
    await s.call(s.owner, "PUT", "/maintenance_order", {
      groupIds: [s.group.id],
    });
    await db.delete(notificationTable);
    await raise(3, true);
    expect(await told()).toEqual([s.owner.id]);
  });
});
