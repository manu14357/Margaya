import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import deleteAccountData from "../../apps/api/src/user/controllers/delete-account-data";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  assignTask,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { expectRunning, expectStopped, startTimer } from "./helpers/timers";

async function addMember(workspaceId: string, role: string) {
  const userId = `user-${randomUUID()}`;

  const [user] = await db
    .insert(schema.userTable)
    .values({
      id: userId,
      email: `${userId}@example.com`,
      emailVerified: true,
      name: "Other Member",
    })
    .returning();

  await db.insert(schema.workspaceUserTable).values({
    workspaceId,
    userId: user.id,
    role,
    joinedAt: new Date(),
  });

  return user;
}

describe("API integration: account deletion", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("keeps the server's last admin while other people have accounts", async () => {
    const owner = await createWorkspaceMember({ role: "owner" });
    const makeAdmin = (id: string) =>
      db
        .update(schema.userTable)
        .set({ role: "admin" })
        .where(eq(schema.userTable.id, id));
    await makeAdmin(owner.user.id);
    const other = await createWorkspaceMember({ role: "owner" });

    await expect(deleteAccountData(owner.user.id)).rejects.toThrow(
      /only instance admin/,
    );
    expect(await db.select().from(schema.workspaceTable)).toHaveLength(2);

    await makeAdmin(other.user.id);
    await deleteAccountData(owner.user.id);
    expect(await db.select().from(schema.workspaceTable)).toHaveLength(1);
  });

  it("lets the only person on the server go, admin or not", async () => {
    const owner = await createWorkspaceMember({ role: "owner" });
    await db
      .update(schema.userTable)
      .set({ role: "admin" })
      .where(eq(schema.userTable.id, owner.user.id));
    await deleteAccountData(owner.user.id);
    expect(await db.select().from(schema.workspaceTable)).toHaveLength(0);
  });

  it("deletes a workspace the account is the only member of", async () => {
    const owner = await createWorkspaceMember({ role: "owner" });

    await deleteAccountData(owner.user.id);

    const workspaces = await db
      .select()
      .from(schema.workspaceTable)
      .where(eq(schema.workspaceTable.id, owner.workspace.id));

    expect(workspaces).toHaveLength(0);
  });

  it("refuses to delete while the account is the only owner of a shared workspace", async () => {
    const owner = await createWorkspaceMember({
      role: "owner",
      workspaceName: "Acme",
    });
    await addMember(owner.workspace.id, "member");

    await expect(deleteAccountData(owner.user.id)).rejects.toThrow(
      /only active owner of "Acme"/,
    );

    const workspaces = await db
      .select()
      .from(schema.workspaceTable)
      .where(eq(schema.workspaceTable.id, owner.workspace.id));

    expect(workspaces).toHaveLength(1);
  });

  it("doesn't count a co-owner who is banned, until the ban has run out", async () => {
    const owner = await createWorkspaceMember({
      role: "owner",
      workspaceName: "Acme",
    });
    const coOwner = await addMember(owner.workspace.id, "owner");
    const ban = (banExpires: Date | null) =>
      db
        .update(schema.userTable)
        .set({ banned: true, banExpires })
        .where(eq(schema.userTable.id, coOwner.id));
    const memberships = () =>
      db
        .select()
        .from(schema.workspaceUserTable)
        .where(eq(schema.workspaceUserTable.userId, owner.user.id));

    await ban(null);
    await expect(deleteAccountData(owner.user.id)).rejects.toThrow(/"Acme"/);
    expect(await memberships()).toHaveLength(1);

    await ban(new Date(Date.now() - 60_000));
    await deleteAccountData(owner.user.id);
    expect(await memberships()).toHaveLength(0);
  });

  it("leaves a shared workspace that keeps another owner", async () => {
    const owner = await createWorkspaceMember({ role: "owner" });
    await addMember(owner.workspace.id, "owner");

    await deleteAccountData(owner.user.id);

    const workspaces = await db
      .select()
      .from(schema.workspaceTable)
      .where(eq(schema.workspaceTable.id, owner.workspace.id));
    const members = await db
      .select()
      .from(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.userId, owner.user.id));

    expect(workspaces).toHaveLength(1);
    expect(members).toHaveLength(0);
  });

  it("keeps tasks, time entries, and activity of another workspace after the user row is deleted", async () => {
    const host = await createWorkspaceMember({ role: "owner" });
    const guest = await addMember(host.workspace.id, "member");
    const { project } = await createProjectFixture({
      workspaceId: host.workspace.id,
    });

    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        userId: guest.id,
        title: "Assigned to the leaving user",
        status: "to-do",
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();

    const [timeEntry] = await db
      .insert(schema.timeEntryTable)
      .values({
        taskId: task.id,
        userId: guest.id,
        startTime: new Date(Date.now() - 60_000),
        endTime: new Date(),
        duration: 60,
      })
      .returning();

    const [activity] = await db
      .insert(schema.activityTable)
      .values({
        taskId: task.id,
        userId: guest.id,
        type: "comment",
        content: "Worth keeping",
      })
      .returning();

    await deleteAccountData(guest.id);
    await db.delete(schema.userTable).where(eq(schema.userTable.id, guest.id));

    const [remainingTask] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, task.id));
    const [remainingTimeEntry] = await db
      .select()
      .from(schema.timeEntryTable)
      .where(eq(schema.timeEntryTable.id, timeEntry.id));
    const [remainingActivity] = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.id, activity.id));

    expect(remainingTask?.title).toBe("Assigned to the leaving user");
    expect(remainingTask?.userId).toBeNull();
    expect(remainingTimeEntry?.duration).toBe(60);
    expect(remainingTimeEntry?.userId).toBeNull();
    expect(remainingActivity?.content).toBe("Worth keeping");
    expect(remainingActivity?.userId).toBeNull();
  });

  it("stops the account's running timer, and nobody else's", async () => {
    const host = await createWorkspaceMember({ role: "owner" });
    const leaving = await addMember(host.workspace.id, "member");
    const theirs = await startTimer(host.workspace.id, leaving.id);
    const mine = await startTimer(host.workspace.id, host.user.id);

    await deleteAccountData(leaving.id);
    expect(await expectStopped(theirs)).toBe(leaving.id);
    await db
      .delete(schema.userTable)
      .where(eq(schema.userTable.id, leaving.id));

    expect(await expectStopped(theirs)).toBeNull();
    await expectRunning(mine);
  });

  it("leaves the timer running when the account can't be deleted", async () => {
    const owner = await createWorkspaceMember({ role: "owner" });
    await addMember(owner.workspace.id, "member");
    const entry = await startTimer(owner.workspace.id, owner.user.id);

    await expect(deleteAccountData(owner.user.id)).rejects.toThrow();

    await expectRunning(entry);
  });

  it("moves each task to its next assignee before the user row goes", async () => {
    const host = await createWorkspaceMember({ role: "owner" });
    const leaving = await addMember(host.workspace.id, "member");
    const { project } = await createProjectFixture({
      workspaceId: host.workspace.id,
    });
    const old = new Date("2022-02-02T02:02:02.000Z");
    const [shared, solo] = await db
      .insert(schema.taskTable)
      .values([
        { projectId: project.id, title: "Shared", number: 1, updatedAt: old },
        { projectId: project.id, title: "Solo", number: 2, updatedAt: old },
      ])
      .returning();
    await assignTask(shared.id, [leaving.id, host.user.id]);
    await assignTask(solo.id, [leaving.id]);
    await db
      .update(schema.taskTable)
      .set({ updatedAt: old })
      .where(eq(schema.taskTable.projectId, project.id));

    await deleteAccountData(leaving.id);
    await db
      .delete(schema.userTable)
      .where(eq(schema.userTable.id, leaving.id));

    const assigneesOf = async (taskId: string) =>
      (
        await db
          .select({ userId: schema.taskAssigneeTable.userId })
          .from(schema.taskAssigneeTable)
          .where(eq(schema.taskAssigneeTable.taskId, taskId))
      ).map((row) => row.userId);
    const [sharedAfter] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, shared.id));
    const [soloAfter] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, solo.id));

    expect(await assigneesOf(shared.id)).toEqual([host.user.id]);
    expect(sharedAfter?.userId).toBe(host.user.id);
    expect(await assigneesOf(solo.id)).toEqual([]);
    expect(soloAfter?.userId).toBeNull();
    // Not an edit: no history and no "last updated" bump.
    expect(sharedAfter?.updatedAt).toEqual(old);
    expect(
      await db
        .select()
        .from(schema.activityTable)
        .where(eq(schema.activityTable.taskId, shared.id)),
    ).toEqual([]);
  });

  it("removes the stored avatar with the account", async () => {
    const member = await createWorkspaceMember({ role: "owner" });

    const [avatar] = await db
      .insert(schema.userAvatarTable)
      .values({
        userId: member.user.id,
        mimeType: "image/png",
        size: 8,
        data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      })
      .returning();

    await db
      .delete(schema.userTable)
      .where(eq(schema.userTable.id, member.user.id));

    const avatars = await db
      .select()
      .from(schema.userAvatarTable)
      .where(eq(schema.userAvatarTable.id, avatar.id));

    expect(avatars).toHaveLength(0);
  });
});

describe("API integration: avatar routes", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("stores an uploaded avatar and serves it back without authentication", async () => {
    const member = await createWorkspaceMember({ role: "owner" });
    mockAuthenticatedSession(member.user);
    const { app } = createApp();

    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02,
    ]);

    const uploadResponse = await app.request("/api/user/avatar", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contentType: "image/png",
        data: png.toString("base64"),
      }),
    });

    expect(uploadResponse.status).toBe(200);
    const avatar = (await uploadResponse.json()) as {
      id: string;
      url: string;
      size: number;
    };
    expect(avatar.url).toBe(`/api/user/avatar/${avatar.id}`);
    expect(avatar.size).toBe(png.length);

    const downloadResponse = await app.request(avatar.url);

    expect(downloadResponse.status).toBe(200);
    expect(downloadResponse.headers.get("content-type")).toBe("image/png");
    expect(downloadResponse.headers.get("x-content-type-options")).toBe(
      "nosniff",
    );
    expect(Buffer.from(await downloadResponse.arrayBuffer())).toEqual(png);
  });

  it("rejects bytes that do not match the declared image type", async () => {
    const member = await createWorkspaceMember({ role: "owner" });
    mockAuthenticatedSession(member.user);
    const { app } = createApp();

    const response = await app.request("/api/user/avatar", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contentType: "image/png",
        data: Buffer.from("<html></html>").toString("base64"),
      }),
    });

    expect(response.status).toBe(400);
  });

  it("replaces the previous avatar and retires its URL", async () => {
    const member = await createWorkspaceMember({ role: "owner" });
    mockAuthenticatedSession(member.user);
    const { app } = createApp();

    const upload = (contentType: string, data: Buffer) =>
      app.request("/api/user/avatar", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contentType,
          data: data.toString("base64"),
        }),
      });

    const first = (await (
      await upload(
        "image/png",
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      )
    ).json()) as { id: string; url: string };

    const second = (await (
      await upload("image/jpeg", Buffer.from([0xff, 0xd8, 0xff, 0x01]))
    ).json()) as { id: string; url: string };

    expect(second.id).not.toBe(first.id);
    expect((await app.request(first.url)).status).toBe(404);
    expect((await app.request(second.url)).status).toBe(200);

    const rows = await db
      .select()
      .from(schema.userAvatarTable)
      .where(eq(schema.userAvatarTable.userId, member.user.id));
    expect(rows).toHaveLength(1);
  });

  it("deletes the avatar of the current user", async () => {
    const member = await createWorkspaceMember({ role: "owner" });
    mockAuthenticatedSession(member.user);
    const { app } = createApp();

    await app.request("/api/user/avatar", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contentType: "image/png",
        data: Buffer.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        ]).toString("base64"),
      }),
    });

    const response = await app.request("/api/user/avatar", {
      method: "DELETE",
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ deleted: true });

    const rows = await db
      .select()
      .from(schema.userAvatarTable)
      .where(eq(schema.userAvatarTable.userId, member.user.id));
    expect(rows).toHaveLength(0);
  });

  it("requires authentication to upload an avatar", async () => {
    const { app } = createApp();

    const response = await app.request("/api/user/avatar", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contentType: "image/png", data: "" }),
    });

    expect(response.status).toBe(401);
  });
});
