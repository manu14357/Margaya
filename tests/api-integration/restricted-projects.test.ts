import type { User } from "better-auth/types";
import { eq } from "drizzle-orm";
import type { WSContext } from "hono/ws";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  inspectionLotTable,
  inventoryDocumentTable,
  itemTable,
  projectMemberTable,
  purchaseOrderTable,
  riskTable,
  supplierTable,
  unitTable,
  workOrderTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { getScopeRisks } from "../../apps/api/src/delivery/risk";
import { createApp } from "../../apps/api/src/index";
import {
  addConnection,
  initializeWebSocketAdapter,
  PROJECT_ACCESS_REVOKED_CLOSE_CODE,
  removeConnection,
} from "../../apps/api/src/ws";
import { mockAuthenticatedSession } from "./helpers/auth";
import { json } from "./helpers/cycles";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import {
  floorScene,
  type Json,
  ok,
  orderRow,
} from "./helpers/production-floor";

// PLAN 5.1: restricted projects. A restricted project is reached only by its
// members and by workspace owners and admins. Everyone else gets 404 from
// every project route, and workspace-wide reads leave its data out.

const SECRET = "Zebracorn secret";

async function seed() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  const outsider = await addWorkspaceMember(workspace.id, "member");
  const reader = await addWorkspaceMember(workspace.id, "member");

  const { project } = await createProjectFixture({
    workspaceId: workspace.id,
    name: "Secret project",
    slug: "sec",
  });
  const { project: open } = await createProjectFixture({
    workspaceId: workspace.id,
    name: "Open project",
    slug: "opn",
  });
  await db
    .update(schema.projectTable)
    .set({ intakeEnabled: true })
    .where(eq(schema.projectTable.id, project.id));

  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: project.id,
      title: SECRET,
      status: "to-do",
      // Clear of the numbers the API hands out to tasks it creates.
      number: 1000,
    })
    .returning();
  const [openTask] = await db
    .insert(schema.taskTable)
    .values({
      projectId: open.id,
      title: "Zebracorn open",
      status: "to-do",
      // Clear of the numbers the API hands out to tasks it creates.
      number: 1000,
    })
    .returning();
  const [cycle] = await db
    .insert(schema.cycleTable)
    .values({ projectId: project.id, name: "Secret cycle" })
    .returning();
  const [module] = await db
    .insert(schema.moduleTable)
    .values({ projectId: project.id, name: "Secret module" })
    .returning();
  const [page] = await db
    .insert(schema.pageTable)
    .values({
      workspaceId: workspace.id,
      projectId: project.id,
      title: "Zebracorn page",
      access: "public",
      ownerId: owner.id,
    })
    .returning();
  const [label] = await db
    .insert(schema.labelTable)
    .values({
      name: "secret-label",
      color: "#000000",
      taskId: task?.id,
      workspaceId: workspace.id,
    })
    .returning();
  if (!task || !openTask || !cycle || !module || !page || !label) {
    throw new Error("Failed to seed the restricted project");
  }

  // Seeded while the project was open: a notification and a favourite of
  // the outsider, which must disappear (not be deleted) once restricted.
  await db.insert(schema.notificationTable).values({
    userId: outsider.id,
    title: SECRET,
    content: SECRET,
    type: "task_updated",
    resourceId: task.id,
    resourceType: "task",
    workspaceId: workspace.id,
  });
  await db.insert(schema.favoriteTable).values({
    userId: outsider.id,
    workspaceId: workspace.id,
    entityType: "project",
    entityId: project.id,
  });

  const { app } = createApp();
  const as = (user: User) => {
    mockAuthenticatedSession(user);
    return app;
  };

  // The owner restricts the project and adds the member and the reader.
  let response = await as(owner).request(
    `/api/project/${project.id}/access/visibility`,
    json("PUT", { visibility: "restricted" }),
  );
  expect(response.status, await response.clone().text()).toBe(200);
  response = await as(owner).request(
    `/api/project/${project.id}/access/members`,
    json("POST", { userId: member.id, role: "member" }),
  );
  expect(response.status, await response.clone().text()).toBe(200);
  response = await as(owner).request(
    `/api/project/${project.id}/access/members`,
    json("POST", { userId: reader.id, role: "viewer" }),
  );
  expect(response.status, await response.clone().text()).toBe(200);

  return {
    app,
    as,
    workspace,
    owner,
    admin,
    member,
    outsider,
    reader,
    project,
    open,
    task,
    openTask,
    cycle,
    module,
    page,
    label,
  };
}

type Scene = Awaited<ReturnType<typeof seed>>;
type Call = { name: string; path: string; init?: RequestInit };

/** Routes of the restricted project itself: 404 for outsiders. */
function projectCalls(s: Scene): Call[] {
  const w = s.workspace.id;
  const p = s.project.id;
  return [
    { name: "project", path: `/api/project/${p}` },
    { name: "access", path: `/api/project/${p}/access` },
    { name: "board", path: `/api/task/tasks/${p}` },
    { name: "task", path: `/api/task/${s.task.id}` },
    { name: "task by key", path: `/api/task/by-key/${w}/SEC-1000` },
    { name: "activity", path: `/api/activity/${s.task.id}` },
    { name: "columns", path: `/api/column/${p}` },
    { name: "cycles", path: `/api/cycle/project/${p}` },
    { name: "cycle", path: `/api/cycle/${s.cycle.id}` },
    { name: "modules", path: `/api/module/project/${p}` },
    { name: "module", path: `/api/module/${s.module.id}` },
    { name: "intake", path: `/api/intake/project/${p}` },
    { name: "pages", path: `/api/page/project/${p}` },
    { name: "page", path: `/api/page/${s.page.id}` },
    { name: "page templates", path: `/api/page/project/${p}/templates` },
    { name: "task labels", path: `/api/label/task/${s.task.id}` },
    { name: "views", path: `/api/view?workspaceId=${w}&projectId=${p}` },
    {
      name: "archive",
      path: `/api/archive/summary?workspaceId=${w}&projectId=${p}`,
    },
    {
      name: "analytics",
      path: `/api/analytics/overview?workspaceId=${w}&projectIds=${p}`,
    },
    {
      name: "task query",
      path: "/api/task-query",
      init: json("POST", { workspaceId: w, scope: { projectIds: [p] } }),
    },
    {
      name: "export",
      path: "/api/task-export",
      init: json("POST", { workspaceId: w, format: "csv", projectIds: [p] }),
    },
  ];
}

/** Workspace-wide reads: the restricted project's data must not show. */
function workspaceCalls(s: Scene): Call[] {
  const w = s.workspace.id;
  return [
    { name: "project list", path: `/api/project?workspaceId=${w}` },
    {
      name: "search",
      path: `/api/search?q=Zebracorn&workspaceId=${w}`,
    },
    {
      name: "task query",
      path: "/api/task-query",
      init: json("POST", { workspaceId: w }),
    },
    { name: "notifications", path: "/api/notification" },
    { name: "inbox", path: `/api/notification/inbox?workspaceId=${w}` },
    { name: "favourites", path: `/api/favorite?workspaceId=${w}` },
    { name: "labels", path: `/api/label/workspace/${w}` },
    { name: "analytics", path: `/api/analytics/overview?workspaceId=${w}` },
    { name: "archive", path: `/api/archive/summary?workspaceId=${w}` },
  ];
}

/** Ids and names that reveal the restricted project. */
function secrets(s: Scene) {
  return [s.project.id, s.task.id, SECRET, "Secret project", s.label.id];
}

describe("API integration: restricted projects", () => {
  beforeAll(async () => {
    await initializeWebSocketAdapter();
  });
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("answers 404 to non-members on every project route, and 200 to members, admins and owners", async () => {
    const s = await seed();
    for (const call of projectCalls(s)) {
      const outsider = await s.as(s.outsider).request(call.path, call.init);
      expect(outsider.status, `outsider: ${call.name}`).toBe(404);
      const body = await outsider.text();
      for (const secret of secrets(s)) {
        expect(body, `outsider: ${call.name}`).not.toContain(secret);
      }
      for (const [who, user] of [
        ["member", s.member],
        ["admin", s.admin],
        ["owner", s.owner],
      ] as const) {
        const response = await s.as(user).request(call.path, call.init);
        expect(
          response.status,
          `${who}: ${call.name} ${await response.clone().text()}`,
        ).toBe(200);
      }
    }
  });

  it("leaves the restricted project out of workspace-wide reads for non-members only", async () => {
    const s = await seed();
    for (const call of workspaceCalls(s)) {
      const outsider = await s.as(s.outsider).request(call.path, call.init);
      expect(
        outsider.status,
        `outsider: ${call.name} ${await outsider.clone().text()}`,
      ).toBe(200);
      const body = await outsider.text();
      for (const secret of secrets(s)) {
        expect(body, `outsider: ${call.name}`).not.toContain(secret);
      }
    }
    // Members, admins and owners still find it.
    for (const user of [s.member, s.admin, s.owner]) {
      for (const name of ["project list", "search", "task query"]) {
        const call = workspaceCalls(s).find((c) => c.name === name);
        if (!call) throw new Error(name);
        const response = await s.as(user).request(call.path, call.init);
        expect(await response.text(), name).toContain(s.project.id);
      }
    }
    // The open project stays visible to the outsider.
    const list = await s
      .as(s.outsider)
      .request(`/api/project?workspaceId=${s.workspace.id}`);
    expect(await list.text()).toContain(s.open.id);
  });

  it("keeps hidden favourites for when access comes back", async () => {
    const s = await seed();
    await s
      .as(s.outsider)
      .request(`/api/favorite?workspaceId=${s.workspace.id}`);
    const rows = await db
      .select()
      .from(schema.favoriteTable)
      .where(eq(schema.favoriteTable.userId, s.outsider.id));
    expect(rows).toHaveLength(1);

    const create = await s.as(s.outsider).request(
      "/api/favorite",
      json("POST", {
        workspaceId: s.workspace.id,
        entityType: "task",
        entityId: s.task.id,
      }),
    );
    expect([400, 404]).toContain(create.status);

    await s
      .as(s.owner)
      .request(
        `/api/project/${s.project.id}/access/members`,
        json("POST", { userId: s.outsider.id, role: "member" }),
      );
    const favourites = await s
      .as(s.outsider)
      .request(`/api/favorite?workspaceId=${s.workspace.id}`);
    expect(await favourites.text()).toContain(s.project.id);
  });

  it("caps a member's rights by their project role", async () => {
    const s = await seed();
    const create = (user: User) =>
      s.as(user).request(
        `/api/task/${s.project.id}`,
        json("POST", {
          title: "New",
          description: "",
          status: "to-do",
          priority: "low",
        }),
      );
    expect((await create(s.reader)).status).toBe(403);
    const read = await s.as(s.reader).request(`/api/task/${s.task.id}`);
    expect(read.status).toBe(200);
    const created = await create(s.member);
    expect(created.status, await created.clone().text()).toBe(200);
    // The workspace role still caps the project role: a viewer stays a
    // viewer even with the admin project role.
    const viewer = await addWorkspaceMember(s.workspace.id, "viewer");
    await s
      .as(s.owner)
      .request(
        `/api/project/${s.project.id}/access/members`,
        json("POST", { userId: viewer.id, role: "admin" }),
      );
    expect((await create(viewer)).status).toBe(403);
  });

  it("lets owners, admins and the lead manage access, and nobody else", async () => {
    const s = await seed();
    const restrict = (user: User, visibility: string) =>
      s
        .as(user)
        .request(
          `/api/project/${s.project.id}/access/visibility`,
          json("PUT", { visibility }),
        );
    expect((await restrict(s.outsider, "open")).status).toBe(404);
    expect((await restrict(s.member, "open")).status).toBe(403);
    expect((await restrict(s.admin, "restricted")).status).toBe(200);

    await db
      .update(schema.projectTable)
      .set({ leadUserId: s.member.id })
      .where(eq(schema.projectTable.id, s.project.id));
    const opened = await restrict(s.member, "open");
    expect(opened.status).toBe(200);
    expect(((await opened.json()) as { visibility: string }).visibility).toBe(
      "open",
    );
    // Open again: the outsider is back in.
    const project = await s
      .as(s.outsider)
      .request(`/api/project/${s.project.id}`);
    expect(project.status).toBe(200);

    // Roles must exist; members must belong to the workspace.
    const badRole = await s
      .as(s.owner)
      .request(
        `/api/project/${s.project.id}/access/members/${s.member.id}`,
        json("PATCH", { role: "nope" }),
      );
    expect(badRole.status).toBe(400);
    const stranger = await createWorkspaceMember();
    const badUser = await s
      .as(s.owner)
      .request(
        `/api/project/${s.project.id}/access/members`,
        json("POST", { userId: stranger.user.id, role: "member" }),
      );
    expect(badUser.status).toBe(400);
  });

  it("creates a restricted project with its creator as the only member", async () => {
    const s = await seed();
    const response = await s.as(s.member).request(
      "/api/project",
      json("POST", {
        workspaceId: s.workspace.id,
        name: "Private",
        icon: "Layout",
        slug: "prv",
        visibility: "restricted",
      }),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const created = (await response.json()) as {
      id: string;
      visibility: string;
    };
    expect(created.visibility).toBe("restricted");
    expect(
      (await s.as(s.outsider).request(`/api/project/${created.id}`)).status,
    ).toBe(404);
    const access = await s
      .as(s.member)
      .request(`/api/project/${created.id}/access`);
    const body = (await access.json()) as { members: { userId: string }[] };
    expect(body.members.map((m) => m.userId)).toEqual([s.member.id]);
  });

  it("refuses the project socket to non-members and closes it on removal", async () => {
    const s = await seed();
    const closed: number[] = [];
    const ws = {
      send: () => {},
      close: (code: number) => closed.push(code),
    } as unknown as WSContext;
    const conn = addConnection(s.project.id, ws, s.member.id, s.member.id);
    try {
      const removed = await s
        .as(s.owner)
        .request(`/api/project/${s.project.id}/access/members/${s.member.id}`, {
          method: "DELETE",
        });
      expect(removed.status).toBe(200);
      // Broadcasts are batched for 100 ms, then re-checked.
      await expect
        .poll(() => closed, { timeout: 3000 })
        .toContain(PROJECT_ACCESS_REVOKED_CLOSE_CODE);
      expect(
        (await s.as(s.member).request(`/api/project/${s.project.id}`)).status,
      ).toBe(404);
    } finally {
      removeConnection(s.project.id, conn);
    }

    // An admin's socket survives a member change.
    const adminClosed: number[] = [];
    const adminWs = {
      send: () => {},
      close: (code: number) => adminClosed.push(code),
    } as unknown as WSContext;
    const adminConn = addConnection(
      s.project.id,
      adminWs,
      s.admin.id,
      s.admin.id,
    );
    try {
      await s
        .as(s.owner)
        .request(`/api/project/${s.project.id}/access/members/${s.reader.id}`, {
          method: "DELETE",
        });
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(adminClosed).toEqual([]);
    } finally {
      removeConnection(s.project.id, adminConn);
    }
  });

  describe("acting on a second project", () => {
    const pageIn = async (s: Scene, ownerId: string, projectId: string) => {
      const [page] = await db
        .insert(schema.pageTable)
        .values({
          workspaceId: s.workspace.id,
          projectId,
          title: "Movable",
          access: "public",
          ownerId,
        })
        .returning();
      if (!page) throw new Error("no page");
      return page;
    };
    const movePage = (
      s: Scene,
      user: User,
      pageId: string,
      projectId: string,
    ) =>
      s
        .as(user)
        .request(`/api/page/${pageId}/move`, json("POST", { projectId }));
    const projectOfPage = async (pageId: string) => {
      const [row] = await db
        .select({ projectId: schema.pageTable.projectId })
        .from(schema.pageTable)
        .where(eq(schema.pageTable.id, pageId));
      return row?.projectId;
    };

    it("won't move a page into a project where the caller only reads", async () => {
      const s = await seed();
      const page = await pageIn(s, s.reader.id, s.open.id);
      const response = await movePage(s, s.reader, page.id, s.project.id);
      expect(response.status).toBe(403);
      expect(await projectOfPage(page.id)).toBe(s.open.id);
    });

    it("moves a page into a restricted project where the caller may edit", async () => {
      const s = await seed();
      const page = await pageIn(s, s.member.id, s.open.id);
      const response = await movePage(s, s.member, page.id, s.project.id);
      expect(response.status, await response.clone().text()).toBe(200);
      expect(await projectOfPage(page.id)).toBe(s.project.id);
    });

    it("reads a restricted destination as missing to someone outside it", async () => {
      const s = await seed();
      const page = await pageIn(s, s.outsider.id, s.open.id);
      const response = await movePage(s, s.outsider, page.id, s.project.id);
      expect(response.status).toBe(404);
      expect(await projectOfPage(page.id)).toBe(s.open.id);
    });

    const createLabel = (s: Scene, user: User, taskId: string, name: string) =>
      s.as(user).request(
        "/api/label",
        json("POST", {
          workspaceId: s.workspace.id,
          name,
          color: "#112233",
          taskId,
        }),
      );
    const attachLabel = (s: Scene, user: User, id: string, taskId: string) =>
      s.as(user).request(`/api/label/${id}/task`, json("PUT", { taskId }));
    const labelNamesOn = async (taskId: string) =>
      (
        await db
          .select({ name: schema.labelTable.name })
          .from(schema.labelTable)
          .where(eq(schema.labelTable.taskId, taskId))
      ).map((row) => row.name);
    const seedLabel = async (s: Scene, name: string, taskId: string | null) => {
      const [label] = await db
        .insert(schema.labelTable)
        .values({ name, color: "#445566", taskId, workspaceId: s.workspace.id })
        .returning();
      if (!label) throw new Error("no label");
      return label;
    };

    it("won't label a task in a project where the caller only reads", async () => {
      const s = await seed();
      const fromWorkspace = await seedLabel(s, "workspace-wide", null);
      const onOpenTask = await seedLabel(s, "on-open-task", s.openTask.id);

      const created = await createLabel(s, s.reader, s.task.id, "from-reader");
      expect(created.status).toBe(403);
      expect(
        (await attachLabel(s, s.reader, fromWorkspace.id, s.task.id)).status,
      ).toBe(403);
      expect(
        (await attachLabel(s, s.reader, onOpenTask.id, s.task.id)).status,
      ).toBe(403);

      expect(await labelNamesOn(s.task.id)).toEqual(["secret-label"]);
      expect(await labelNamesOn(s.openTask.id)).toEqual(["on-open-task"]);
    });

    it("labels a task where the caller may", async () => {
      const s = await seed();
      const fromWorkspace = await seedLabel(s, "workspace-wide", null);
      const created = await createLabel(s, s.member, s.task.id, "from-member");
      expect(created.status, await created.clone().text()).toBe(200);
      const attached = await attachLabel(
        s,
        s.member,
        fromWorkspace.id,
        s.task.id,
      );
      expect(attached.status, await attached.clone().text()).toBe(200);
      expect((await labelNamesOn(s.task.id)).sort()).toEqual(
        ["from-member", "secret-label", "workspace-wide"].sort(),
      );
    });

    it("reads a task out of the caller's reach as missing when labelling", async () => {
      const s = await seed();
      const fromWorkspace = await seedLabel(s, "workspace-wide", null);
      const created = await createLabel(s, s.outsider, s.task.id, "nope");
      expect(created.status).toBe(404);
      expect(await created.text()).toBe("Task not found");
      const attached = await attachLabel(
        s,
        s.outsider,
        fromWorkspace.id,
        s.task.id,
      );
      expect(attached.status).toBe(404);
      expect(await attached.text()).toBe("Task not found");
    });

    it("keeps its answers for an unknown task and another workspace's", async () => {
      const s = await seed();
      const fromWorkspace = await seedLabel(s, "workspace-wide", null);
      const foreign = await createWorkspaceMember();
      const { project: elsewhere } = await createProjectFixture({
        workspaceId: foreign.workspace.id,
      });
      const [foreignTask] = await db
        .insert(schema.taskTable)
        .values({ projectId: elsewhere.id, title: "Foreign", number: 1000 })
        .returning();
      const foreignId = foreignTask?.id ?? "";

      expect((await createLabel(s, s.member, "missing", "x")).status).toBe(404);
      expect((await createLabel(s, s.member, foreignId, "x")).status).toBe(404);
      expect(
        (await attachLabel(s, s.member, fromWorkspace.id, "missing")).status,
      ).toBe(404);
      expect(
        (await attachLabel(s, s.member, fromWorkspace.id, foreignId)).status,
      ).toBe(400);
    });

    it("won't let someone capped to viewer edit or delete their own comment", async () => {
      const s = await seed();
      const seedComment = async (userId: string) => {
        const [row] = await db
          .insert(schema.activityTable)
          .values({
            taskId: s.task.id,
            type: "comment",
            userId,
            content: "before",
          })
          .returning();
        if (!row) throw new Error("no comment");
        return row;
      };
      const contentOf = async (id: string) => {
        const [row] = await db
          .select({ content: schema.activityTable.content })
          .from(schema.activityTable)
          .where(eq(schema.activityTable.id, id));
        return row?.content;
      };
      const edit = (user: User, activityId: string) =>
        s
          .as(user)
          .request(
            "/api/activity/comment",
            json("PUT", { activityId, comment: "after" }),
          );
      const remove = (user: User, activityId: string) =>
        s
          .as(user)
          .request("/api/activity/comment", json("DELETE", { activityId }));

      const capped = await seedComment(s.reader.id);
      expect((await edit(s.reader, capped.id)).status).toBe(403);
      expect((await remove(s.reader, capped.id)).status).toBe(403);
      expect(await contentOf(capped.id)).toBe("before");

      const allowed = await seedComment(s.member.id);
      const edited = await edit(s.member, allowed.id);
      expect(edited.status, await edited.clone().text()).toBe(200);
      const removed = await remove(s.member, allowed.id);
      expect(removed.status, await removed.clone().text()).toBe(200);
    });
  });

  describe("work orders of several projects at once", () => {
    const RELEASE = ["material_short", "item_not_released"];

    /** One draft in an open project and one in a restricted project. */
    const orders = async (projectRole: string) => {
      const s = await floorScene();
      const { project } = await createProjectFixture({
        workspaceId: s.workspaceId,
      });
      const draft = async (values: Json = {}) =>
        ok(
          await s.request(s.owner, "POST", s.orders, {
            itemId: s.itemId,
            quantity: "1",
            ...values,
          }),
        );
      const open = await draft();
      const closed = await draft({ projectId: project.id });
      await db.insert(schema.workspaceRoleTable).values({
        workspaceId: s.workspaceId,
        role: "no-orders",
        permission: JSON.stringify({ project: ["read"], task: ["read"] }),
      });
      await db
        .update(schema.projectTable)
        .set({ visibility: "restricted" })
        .where(eq(schema.projectTable.id, project.id));
      const person = await addWorkspaceMember(s.workspaceId, "member");
      await db
        .insert(projectMemberTable)
        .values({ projectId: project.id, userId: person.id, role: projectRole })
        .onConflictDoUpdate({
          target: [projectMemberTable.projectId, projectMemberTable.userId],
          set: { role: projectRole },
        });
      return { ...s, project, openOrder: open, closedOrder: closed, person };
    };
    it("won't release in bulk what the caller only reads", async () => {
      const s = await orders("viewer");
      const single = await s.request(
        s.person,
        "POST",
        `${s.orders}/${s.closedOrder.id}/release`,
        { acknowledgedWarnings: RELEASE },
      );
      expect(single.status).toBe(403);
      const { results } = await ok(
        await s.request(s.person, "POST", `${s.orders}/release`, {
          orderIds: [s.closedOrder.id, s.openOrder.id],
          acknowledgedWarnings: RELEASE,
        }),
      );
      expect(results).toMatchObject([
        {
          orderId: s.closedOrder.id,
          number: s.closedOrder.number,
          released: false,
          error: "Your role can't release orders in this project",
        },
        { orderId: s.openOrder.id, released: true, error: null },
      ]);
      expect((await orderRow(s.closedOrder.id)).status).toBe("draft");
      expect((await orderRow(s.openOrder.id)).status).toBe("released");
    });

    it("won't make a part for an order the caller only reads", async () => {
      const s = await orders("viewer");
      const child = await s.request(s.person, "POST", s.orders, {
        itemId: s.itemId,
        quantity: "1",
        parentWorkOrderId: s.closedOrder.id,
      });
      expect(child.status).toBe(403);
    });

    it("lists no orders of a project whose role reads none", async () => {
      const s = await orders("no-orders");
      const get = (path: string) => s.request(s.person, "GET", path);
      expect((await get(`${s.orders}/${s.closedOrder.id}`)).status).toBe(403);
      const ids = (await ok(await get(s.orders))).orders.map(
        (order: Json) => order.id,
      );
      expect(ids).toContain(s.openOrder.id);
      expect(ids).not.toContain(s.closedOrder.id);
      const ofTask = await get(
        `/production/${s.workspaceId}/tasks/${s.closedOrder.taskId}/order`,
      );
      expect(ofTask.status).toBe(403);
    });

    it("keeps them out of search, scans and exports too", async () => {
      const s = await orders("no-orders");
      const get = (path: string) => s.request(s.person, "GET", path);
      const find = async (number: string) =>
        (
          await ok(
            await get(`/search?q=${number}&workspaceId=${s.workspaceId}`),
          )
        ).results.filter((hit: Json) => hit.type === "record");
      expect(await find(s.openOrder.number)).toHaveLength(1);
      expect(await find(s.closedOrder.number)).toHaveLength(0);

      const scan = (number: string) =>
        get(`/workspace/${s.workspaceId}/scan/${number}`);
      expect((await scan(s.openOrder.number)).status).toBe(200);
      expect((await scan(s.closedOrder.number)).status).toBe(404);

      const csv = await get(
        `/workspace/${s.workspaceId}/records/work_order/export`,
      );
      expect(csv.status).toBe(200);
      const text = await csv.text();
      expect(text).toContain(s.openOrder.number);
      expect(text).not.toContain(s.closedOrder.number);
    });
  });

  describe("quality records of a restricted project", () => {
    /** The seeded workspace with Quality on, and answers read as JSON. */
    const quality = async () => {
      const s = await seed();
      const workspaceId = s.workspace.id;
      for (const appKey of ["items", "inventory", "purchasing", "quality"]) {
        await db
          .insert(workspaceAppTable)
          .values({ workspaceId, appKey, enabled: true });
      }
      const call = async (
        user: User,
        method: string,
        path: string,
        body?: object,
      ) => {
        const response = await s
          .as(user)
          .request(
            `/api/quality${path}`,
            body ? json(method, body) : { method },
          );
        const text = await response.text();
        let data: Json = {};
        if (response.ok) data = JSON.parse(text) as Json;
        return { status: response.status, text, data };
      };
      return { ...s, workspaceId, call, w: `/workspace/${workspaceId}` };
    };

    it("puts a risk on a project only for people who may there", async () => {
      const s = await quality();
      const on = (projectId: string) => ({
        title: "Launch slips",
        targetType: "project",
        projectId,
      });
      const create = (user: User, projectId: string) =>
        s.call(user, "POST", `${s.w}/risks`, on(projectId));
      // The reader is only a viewer on the restricted project.
      expect((await create(s.reader, s.project.id)).status).toBe(403);
      expect((await create(s.outsider, s.project.id)).status).toBe(404);
      const made = await create(s.member, s.project.id);
      expect(made.status, made.text).toBe(200);

      const inOpen = await create(s.reader, s.open.id);
      expect(inOpen.status, inOpen.text).toBe(200);
      const move = (user: User, projectId: string) =>
        s.call(user, "PATCH", `/risk/${inOpen.data.id}`, {
          targetType: "project",
          projectId,
        });
      expect((await move(s.reader, s.project.id)).status).toBe(403);
      expect((await move(s.outsider, s.project.id)).status).toBe(404);
      const [stored] = await db
        .select({ projectId: riskTable.projectId })
        .from(riskTable)
        .where(eq(riskTable.id, inOpen.data.id));
      expect(stored?.projectId).toBe(s.open.id);
      expect((await move(s.member, s.project.id)).status).toBe(200);
    });

    /** One lot opened by hand, then put on a record of the project. */
    const lotOf = async (source: "work order" | "purchase order") => {
      const s = await quality();
      const { workspaceId } = s;
      const [unit] = await db
        .insert(unitTable)
        .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
        .returning();
      const [item] = await db
        .insert(itemTable)
        .values({
          workspaceId,
          number: "R-BOLT",
          kind: "part",
          name: "Bolt",
          unitId: unit?.id ?? "",
        })
        .returning();
      const itemId = item?.id ?? "";
      const plan = await s.call(s.owner, "POST", `${s.w}/inspection-plans`, {
        name: "Bolt check",
        usage: "receipt",
        itemId,
        samplingRule: "first_n",
        sampleCount: 1,
        reviewRequired: true,
        characteristics: [{ name: "Cracks", kind: "pass_fail" }],
      });
      expect(plan.status, plan.text).toBe(200);
      await s.call(
        s.owner,
        "POST",
        `/inspection-plan/${plan.data.id}/activate`,
        {},
      );
      const lot = await s.call(s.owner, "POST", `${s.w}/inspection-lots`, {
        planId: plan.data.id,
        lotSize: "5",
      });
      expect(lot.status, lot.text).toBe(200);
      const values: Partial<typeof inspectionLotTable.$inferInsert> = {};
      if (source === "work order") {
        const [order] = await db
          .insert(workOrderTable)
          .values({
            workspaceId,
            number: "WO-1",
            taskId: s.task.id,
            itemId,
            quantity: "5",
          })
          .returning();
        values.workOrderId = order?.id;
      } else {
        const [supplier] = await db
          .insert(supplierTable)
          .values({
            workspaceId,
            number: "SU-1",
            name: "Acme",
            currency: "USD",
          })
          .returning();
        const [order] = await db
          .insert(purchaseOrderTable)
          .values({
            workspaceId,
            number: "PO-1",
            supplierId: supplier?.id ?? "",
            currency: "USD",
            projectId: s.project.id,
          })
          .returning();
        const [receipt] = await db
          .insert(inventoryDocumentTable)
          .values({
            workspaceId,
            number: "RC-1",
            kind: "receipt",
            sourceType: "purchase_order",
            sourceId: order?.id,
          })
          .returning();
        values.documentId = receipt?.id;
      }
      await db
        .update(inspectionLotTable)
        .set(values)
        .where(eq(inspectionLotTable.id, lot.data.id));
      return { ...s, lot: lot.data, path: `/inspection-lot/${lot.data.id}` };
    };

    for (const source of ["work order", "purchase order"] as const) {
      it(`caps and hides the inspection lot of a ${source}`, async () => {
        const s = await lotOf(source);
        const listed = async (user: User) =>
          (await s.call(user, "GET", `${s.w}/inspection-lots`)).data.lots.map(
            (row: Json) => row.id,
          );
        expect(await listed(s.outsider)).toEqual([]);
        expect((await s.call(s.outsider, "GET", s.path)).status).toBe(404);
        expect(await listed(s.reader)).toEqual([s.lot.id]);
        expect((await s.call(s.reader, "GET", s.path)).status).toBe(200);

        const readings = {
          readings: [
            {
              characteristicId: s.lot.characteristics[0].id,
              sampleIndex: 1,
              result: "pass",
            },
          ],
        };
        const read = (user: User) =>
          s.call(user, "PUT", `${s.path}/readings`, readings);
        const decide = (user: User) =>
          s.call(user, "POST", `${s.path}/decide`, { result: "accepted" });
        const review = (user: User) =>
          s.call(user, "POST", `${s.path}/review`, { approve: true });
        expect((await read(s.reader)).status).toBe(403);
        expect((await read(s.outsider)).status).toBe(404);
        const recorded = await read(s.member);
        expect(recorded.status, recorded.text).toBe(200);
        expect((await decide(s.reader)).status).toBe(403);
        const decided = await decide(s.member);
        expect(decided.status, decided.text).toBe(200);
        // Someone new to the lot, but only a viewer of its project.
        expect((await review(s.reader)).status).toBe(403);
        const reviewed = await review(s.owner);
        expect(reviewed.data.status, reviewed.text).toBe("accepted");
      });
    }
  });

  describe("publishing a draft into another project", () => {
    const draftInOpenProject = async (s: Scene, user: User, title: string) => {
      const created = await s.as(user).request(
        "/api/task-draft",
        json("POST", {
          workspaceId: s.workspace.id,
          projectId: s.open.id,
          title,
        }),
      );
      expect(created.status, await created.clone().text()).toBe(200);
      return ((await created.json()) as { id: string }).id;
    };
    const publish = (s: Scene, user: User, id: string, body: object = {}) =>
      s.as(user).request(`/api/task-draft/${id}/publish`, json("POST", body));
    const projectsOfTasksNamed = async (title: string) =>
      (
        await db
          .select({ projectId: schema.taskTable.projectId })
          .from(schema.taskTable)
          .where(eq(schema.taskTable.title, title))
      ).map((task) => task.projectId);

    it("caps it by the project named in the body, not the stored one", async () => {
      const s = await seed();
      const draftId = await draftInOpenProject(s, s.reader, "Sneaked in");

      // The reader is only a viewer on the restricted project.
      const refused = await publish(s, s.reader, draftId, {
        projectId: s.project.id,
      });
      expect(refused.status, await refused.clone().text()).toBe(403);
      expect(await projectsOfTasksNamed("Sneaked in")).toEqual([]);
      const [stored] = await db
        .select({ projectId: schema.taskDraftTable.projectId })
        .from(schema.taskDraftTable)
        .where(eq(schema.taskDraftTable.id, draftId));
      expect(stored?.projectId).toBe(s.open.id);

      // Where the reader may create, the same draft still publishes.
      const inOpen = await publish(s, s.reader, draftId);
      expect(inOpen.status, await inOpen.clone().text()).toBe(200);
      expect(await projectsOfTasksNamed("Sneaked in")).toEqual([s.open.id]);

      // A project member may move it there, and an outsider reads it as missing.
      const fromMember = await draftInOpenProject(s, s.member, "From a member");
      const allowed = await publish(s, s.member, fromMember, {
        projectId: s.project.id,
      });
      expect(allowed.status, await allowed.clone().text()).toBe(200);
      expect(await projectsOfTasksNamed("From a member")).toEqual([
        s.project.id,
      ]);
      const fromOutsider = await draftInOpenProject(s, s.outsider, "Outside");
      const missing = await publish(s, s.outsider, fromOutsider, {
        projectId: s.project.id,
      });
      expect(missing.status).toBe(404);
      expect(await projectsOfTasksNamed("Outside")).toEqual([]);
    });

    it("asks for the right to link a parent in that project too", async () => {
      const s = await seed();
      await db.insert(schema.workspaceRoleTable).values({
        workspaceId: s.workspace.id,
        role: "task-adder",
        permission: JSON.stringify({
          project: ["read"],
          task: ["create", "read"],
        }),
      });
      await db.insert(projectMemberTable).values({
        projectId: s.project.id,
        userId: s.outsider.id,
        role: "task-adder",
      });
      const draftId = await draftInOpenProject(s, s.outsider, "Adopted");

      const withParent = await publish(s, s.outsider, draftId, {
        projectId: s.project.id,
        parentTaskId: s.task.id,
      });
      expect(withParent.status, await withParent.clone().text()).toBe(403);
      expect(await db.select().from(schema.taskRelationTable)).toEqual([]);

      const plain = await publish(s, s.outsider, draftId, {
        projectId: s.project.id,
      });
      expect(plain.status, await plain.clone().text()).toBe(200);
      expect(await projectsOfTasksNamed("Adopted")).toEqual([s.project.id]);
      expect(await db.select().from(schema.taskRelationTable)).toEqual([]);
    });
  });

  it("hides a restricted blocker from risks computed outside a request", async () => {
    const s = await seed();
    await db.insert(schema.taskRelationTable).values({
      sourceTaskId: s.task.id,
      targetTaskId: s.openTask.id,
      relationType: "blocks",
    });

    const risks = await getScopeRisks("project", s.open.id, s.outsider.id);
    const text = JSON.stringify(risks);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(s.task.id);
    expect(risks.hiddenBlockers).toBe(1);
  });
});
