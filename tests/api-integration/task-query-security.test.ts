import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { getDatabase, schema } from "../../apps/api/src/database";
import {
  projectMemberTable,
  registerItemTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { runTaskQuery } from "../../apps/api/src/task-query";
import { addPerson } from "./helpers/assignees";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { json, queryScene, sorted } from "./helpers/task-query";

describe("API integration: task query access and boundaries", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("refuses scope projects of another workspace", async () => {
    const s = await queryScene();
    const other = await createWorkspaceMember();
    const { project: foreign } = await createProjectFixture({
      workspaceId: other.workspace.id,
    });
    await s.refuse(
      { scope: { projectIds: [s.project.id, foreign.id] } },
      404,
      "Project not found",
    );
    await s.refuse(
      { scope: { projectIds: ["project-missing"] } },
      404,
      "Project not found",
    );
  });

  it("never returns another workspace's tasks, even through a parent id", async () => {
    const s = await queryScene();
    const other = await createWorkspaceMember();
    const { project: foreign, columns } = await createProjectFixture({
      workspaceId: other.workspace.id,
    });
    const [foreignParent, foreignChild] = await db
      .insert(schema.taskTable)
      .values([
        {
          projectId: foreign.id,
          title: "P",
          number: 1,
          status: "to-do",
          columnId: columns.todo.id,
        },
        {
          projectId: foreign.id,
          title: "C",
          number: 2,
          status: "to-do",
          columnId: columns.todo.id,
        },
      ])
      .returning();
    const mine = await s.createTask();
    // A legacy cross-workspace relation must not leak either side.
    await db.insert(schema.taskRelationTable).values([
      {
        sourceTaskId: foreignParent?.id ?? "",
        targetTaskId: foreignChild?.id ?? "",
        relationType: "subtask",
      },
      {
        sourceTaskId: foreignParent?.id ?? "",
        targetTaskId: mine.id,
        relationType: "subtask",
      },
    ]);

    const result = await s.query({
      filters: {
        key: "parent",
        operator: "in",
        values: [foreignParent?.id ?? ""],
      },
      include: ["subTasks"],
    });
    expect(Object.keys(result.tasks)).toEqual([mine.id]);
    expect((await s.query({ mode: "ids" })).ids).toEqual([mine.id]);
  });

  it("searches only non-archived projects unless they are listed", async () => {
    const s = await queryScene();
    const archivedProject = await s.createProject("old");
    await db
      .update(schema.projectTable)
      .set({ archivedAt: new Date() })
      .where(eq(schema.projectTable.id, archivedProject.id));
    const live = await s.createTask();
    const buried = await s.createTask({ projectId: archivedProject.id });

    expect(await s.ids(null)).toEqual([live.id]);
    expect(
      await s.ids(null, { scope: { projectIds: [archivedProject.id] } }),
    ).toEqual([buried.id]);
  });

  it("lets every workspace role read, and nobody else", async () => {
    const s = await queryScene();
    await s.createTask();
    expect((await s.query({ mode: "ids" }, s.viewer)).ids).toHaveLength(1);

    const outsider = await createWorkspaceMember();
    const denied = await s.request({ mode: "ids" }, outsider.user);
    expect(denied.status).toBe(403);

    mockAnonymousSession();
    const anonymous = await s.app.request(
      "/api/task-query",
      json("POST", { workspaceId: s.workspaceId }),
    );
    expect(anonymous.status).toBe(401);
  });

  it("needs task:read on custom roles and API keys", async () => {
    const s = await queryScene();
    await s.createTask();
    const [limited] = await db
      .insert(schema.userTable)
      .values({
        id: `user-${randomUUID()}`,
        email: `${randomUUID()}@example.com`,
        name: "Lim",
      })
      .returning();
    if (!limited) throw new Error("user");
    await db.insert(schema.workspaceUserTable).values({
      workspaceId: s.workspaceId,
      userId: limited.id,
      role: "outsider-role",
      joinedAt: new Date(),
    });
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "outsider-role",
      permission: JSON.stringify({ project: ["read"] }),
    });
    const noRead = await s.request({ mode: "ids" }, limited);
    expect(noRead.status).toBe(403);
    expect(await noRead.text()).toBe("Insufficient permissions");

    mockAnonymousSession();
    const keyFor = async (permissions: Record<string, string[]>) => {
      const key = `margaya_test_${randomUUID()}`;
      await db.insert(schema.apikeyTable).values({
        referenceId: s.owner.id,
        userId: s.owner.id,
        key: createHash("sha256").update(key).digest("base64url"),
        name: "reader",
        createdAt: new Date(),
        updatedAt: new Date(),
        permissions: JSON.stringify(permissions),
        enabled: true,
      });
      return key;
    };
    const { app } = createApp();
    const call = (key: string) =>
      app.request("/api/task-query", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          workspaceId: s.workspaceId,
          mode: "ids",
          filters: { key: "assignee", operator: "in", values: ["none"] },
        }),
      });
    const reader = await call(await keyFor({ task: ["read"] }));
    expect(reader.status).toBe(200);
    expect(((await reader.json()) as { ids: string[] }).ids).toHaveLength(1);
    const writerOnly = await call(await keyFor({ project: ["read"] }));
    expect(writerOnly.status).toBe(403);
    expect(await writerOnly.text()).toBe("Insufficient API key scope");
  });

  it("needs asset:read to group or filter by asset", async () => {
    const s = await queryScene();
    const [press] = await db
      .insert(registerItemTable)
      .values({ workspaceId: s.workspaceId, name: "Press 4", code: "PR-04" })
      .returning();
    if (!press) throw new Error("item");
    await s.createTask();
    const guest = await addPerson(s.workspaceId, "Gus", "guest");
    await db.insert(projectMemberTable).values({
      projectId: s.project.id,
      userId: guest.id,
      role: "viewer",
    });
    const inWeb = { scope: { projectIds: [s.project.id] } };
    const grouped = {
      ...inWeb,
      display: { groupBy: "asset", showEmptyGroups: true },
    };
    const subGrouped = {
      ...inWeb,
      display: { groupBy: "priority", subGroupBy: "asset" },
    };
    const filtered = {
      ...inWeb,
      mode: "ids",
      filters: {
        op: "or",
        children: [
          { key: "priority", operator: "in", values: ["high"] },
          { key: "asset", operator: "in", values: [press.id] },
        ],
      },
    };

    // Members read the register: the empty group names the item.
    const owner = await s.query(grouped);
    expect(owner.groups.map((group) => group.key)).toContain(press.id);
    expect(
      (owner.meta as { assets?: { code: string }[] }).assets?.map(
        (asset) => asset.code,
      ),
    ).toEqual(["PR-04"]);
    expect((await s.query(grouped, s.viewer)).groups).not.toHaveLength(0);

    // A guest has no asset right: refused, whatever names the key.
    for (const body of [grouped, subGrouped, filtered]) {
      const refused = await s.request(body, guest);
      expect(refused.status).toBe(403);
      expect(await refused.text()).toBe("Insufficient permissions");
    }
    expect((await s.query({ ...inWeb, mode: "ids" }, guest)).ids).toHaveLength(
      1,
    );

    // An API key scoped to tasks only can't list the register either.
    mockAnonymousSession();
    const keyFor = async (permissions: Record<string, string[]>) => {
      const key = `margaya_test_${randomUUID()}`;
      await db.insert(schema.apikeyTable).values({
        referenceId: s.owner.id,
        userId: s.owner.id,
        key: createHash("sha256").update(key).digest("base64url"),
        name: "reader",
        createdAt: new Date(),
        updatedAt: new Date(),
        permissions: JSON.stringify(permissions),
        enabled: true,
      });
      return key;
    };
    const { app } = createApp();
    const call = (key: string, body: Record<string, unknown>) =>
      app.request("/api/task-query", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ workspaceId: s.workspaceId, ...body }),
      });
    const taskOnly = await keyFor({ task: ["read"] });
    for (const body of [grouped, filtered]) {
      expect((await call(taskOnly, body)).status).toBe(403);
    }
    expect((await call(taskOnly, { ...inWeb, mode: "ids" })).status).toBe(200);
    const withAssets = await keyFor({ task: ["read"], asset: ["read"] });
    const allowed = await call(withAssets, grouped);
    expect(allowed.status, await allowed.clone().text()).toBe(200);
  });

  it("maps the statement timeout to 503", async () => {
    const s = await queryScene();
    const timeout = Object.assign(
      new Error("canceling statement due to statement timeout"),
      { code: "57014" },
    );
    // db is a lazy proxy; stub the instance behind it.
    vi.spyOn(getDatabase(), "transaction").mockRejectedValueOnce(timeout);
    await s.refuse(
      { mode: "ids" },
      503,
      "Task query took too long; narrow the filters and retry",
    );
  });

  it("refuses bodies above 32 KB", async () => {
    const s = await queryScene();
    mockAuthenticatedSession(s.owner);
    const response = await s.app.request(
      "/api/task-query",
      json("POST", { workspaceId: s.workspaceId, search: "x".repeat(40_000) }),
    );
    expect(response.status).toBe(413);
  });

  it("refuses personal keys and user groups in a public context", async () => {
    const s = await queryScene();
    await s.createTask({ assignees: [s.ben.id], createdBy: s.owner.id });
    const caller = {
      workspaceId: s.workspaceId,
      userId: "",
      publicContext: true,
    };
    const expectRefusal = async (request: object, message: string) => {
      const error = await runTaskQuery(
        { workspaceId: s.workspaceId, ...request },
        caller,
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(HTTPException);
      expect((error as HTTPException).message).toBe(message);
    };
    await expectRefusal(
      { filters: { key: "createdBy", operator: "in", values: [s.owner.id] } },
      "Unsupported filter: createdBy",
    );
    await expectRefusal(
      { filters: { key: "blocked", operator: "in", values: ["true"] } },
      "Unsupported filter: blocked",
    );
    await expectRefusal(
      { filters: { key: "assignee", operator: "in", values: ["me"] } },
      "Unsupported value for assignee: me",
    );
    await expectRefusal(
      { display: { groupBy: "assignee" } },
      "Unsupported group: assignee",
    );
    const result = await runTaskQuery(
      { workspaceId: s.workspaceId, include: ["assignees"] },
      caller,
    );
    expect(Object.keys(result.tasks)).toHaveLength(1);
    expect(result.meta.users).toEqual([]);
  });

  describe("the blocked filter and blockers out of reach", () => {
    const blocked = { key: "blocked", operator: "in", values: ["true"] };
    const clear = { key: "blocked", operator: "in", values: ["false"] };

    const relateBlocks = (sourceTaskId: string, targetTaskId: string) =>
      db
        .insert(schema.taskRelationTable)
        .values({ sourceTaskId, targetTaskId, relationType: "blocks" });

    type Scene = Awaited<ReturnType<typeof queryScene>>;
    const timelineBlocked = async (
      s: Scene,
      user: Scene["owner"],
      projectId = s.project.id,
    ) => {
      mockAuthenticatedSession(user);
      const response = await s.app.request(
        `/api/task-relation/project/${projectId}`,
      );
      expect(response.status, await response.clone().text()).toBe(200);
      const body = (await response.json()) as { blockedTaskIds: string[] };
      return [...body.blockedTaskIds].sort();
    };

    it("counts for a guest only the blockers in their own projects", async () => {
      const s = await queryScene();
      const open = await s.createProject("opn");
      const restricted = await s.createProject("rst");
      await db
        .update(schema.projectTable)
        .set({ visibility: "restricted" })
        .where(eq(schema.projectTable.id, restricted.id));
      const guest = await addPerson(s.workspaceId, "Gus", "guest");
      await db.insert(projectMemberTable).values({
        projectId: s.project.id,
        userId: guest.id,
        role: "viewer",
      });

      const seenBlocker = await s.createTask();
      const bySeen = await s.createTask();
      const byOpen = await s.createTask();
      const byRestricted = await s.createTask();
      await relateBlocks(seenBlocker.id, bySeen.id);
      await relateBlocks(
        (await s.createTask({ projectId: open.id })).id,
        byOpen.id,
      );
      await relateBlocks(
        (await s.createTask({ projectId: restricted.id })).id,
        byRestricted.id,
      );

      const inWeb = { scope: { projectIds: [s.project.id] } };
      const hasHiddenOnes = sorted([bySeen.id, byOpen.id, byRestricted.id]);

      // A guest gets no hint of a blocker outside their projects.
      expect(await s.ids(blocked, {}, guest)).toEqual([bySeen.id]);
      expect(await s.ids(clear, {}, guest)).toEqual(
        sorted([seenBlocker.id, byOpen.id, byRestricted.id]),
      );
      expect(await timelineBlocked(s, guest)).toEqual([bySeen.id]);

      // A member keeps seeing the fact, without the name.
      expect(await s.ids(blocked, inWeb, s.ben)).toEqual(hasHiddenOnes);
      expect(await timelineBlocked(s, s.ben)).toEqual(hasHiddenOnes);
    });

    it("never counts a blocker of another workspace or a trashed project", async () => {
      const s = await queryScene();
      const other = await createWorkspaceMember();
      const { project: foreign } = await createProjectFixture({
        workspaceId: other.workspace.id,
      });
      const [foreignBlocker] = await db
        .insert(schema.taskTable)
        .values({ projectId: foreign.id, title: "Foreign", number: 1 })
        .returning();
      const trashed = await s.createProject("old");
      const trashedBlocker = await s.createTask({ projectId: trashed.id });
      await db
        .update(schema.projectTable)
        .set({ deletedAt: new Date() })
        .where(eq(schema.projectTable.id, trashed.id));

      const byForeign = await s.createTask();
      const byTrashed = await s.createTask();
      await relateBlocks(foreignBlocker?.id ?? "", byForeign.id);
      await relateBlocks(trashedBlocker.id, byTrashed.id);

      expect(await s.ids(blocked)).toEqual([]);
      expect(await s.ids(clear)).toEqual(sorted([byForeign.id, byTrashed.id]));
      expect(await timelineBlocked(s, s.owner)).toEqual([]);
    });
  });
});
