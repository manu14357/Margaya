import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  inspectionRunTable,
  registerItemTable,
  taskRegisterItemTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { json } from "./helpers/cycles";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The asset and location register: CRUD with per-workspace codes, the
// asset permission, task links (hidden projects stay hidden), report labels
// that link public requests to an asset, CSV import and export, and the
// task query's asset filter and grouping.

type User = typeof schema.userTable.$inferSelect;
type Item = {
  id: string;
  code: string;
  name: string;
  kind: string;
  parentId: string | null;
  status: string;
};

async function scene() {
  const { user: admin, workspace } = await createWorkspaceMember({
    role: "admin",
    userName: "Ada",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const { user: outsider } = await createWorkspaceMember({ userName: "Oz" });
  const { project, columns } = await createProjectFixture({
    workspaceId: workspace.id,
    name: "Maintenance",
    slug: "mnt",
  });
  const { project: secret } = await createProjectFixture({
    workspaceId: workspace.id,
    name: "Secret",
    slug: "sec",
  });
  await db
    .update(schema.projectTable)
    .set({ visibility: "restricted" })
    .where(eq(schema.projectTable.id, secret.id));
  const { app } = createApp();

  const as =
    (user: User) =>
    (path: string, init?: RequestInit): Promise<Response> => {
      mockAuthenticatedSession(user);
      return app.request(`/api${path}`, init);
    };

  let number = 100;
  const insertTask = async (
    projectId: string,
    title: string,
    values: Partial<typeof schema.taskTable.$inferInsert> = {},
  ) => {
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId,
        title,
        status: "to-do",
        columnId: projectId === project.id ? columns.todo.id : null,
        number: number++,
        ...values,
      })
      .returning();
    if (!task) throw new Error("task not created");
    return task;
  };

  async function create(user: User, body: Record<string, unknown>) {
    const response = await as(user)(
      "/asset-register",
      json("POST", { workspaceId: workspace.id, kind: "asset", ...body }),
    );
    return response;
  }
  async function createOk(body: Record<string, unknown>) {
    const response = await create(admin, body);
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as Item;
  }

  return {
    app,
    as,
    admin,
    member,
    viewer,
    outsider,
    workspace,
    project,
    columns,
    secret,
    insertTask,
    create,
    createOk,
  };
}

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
});

describe("asset register CRUD", () => {
  it("creates, reads, updates and deletes items with a location tree", async () => {
    const s = await scene();
    const site = await s.createOk({
      kind: "location",
      name: "Plant 1",
      code: "P1",
    });
    const line = await s.createOk({
      kind: "location",
      name: "Line 2",
      code: "P1-L2",
      parentId: site.id,
    });
    const press = await s.createOk({
      name: "Press 4",
      code: "PR-04",
      parentId: line.id,
      properties: [{ key: "Serial", value: "SN-1" }],
      externalRef: "EQ-10004",
      externalUrl: "https://erp.example.com/eq/10004",
    });
    expect(press).toMatchObject({ status: "in_service", parentId: line.id });

    const got = await s.as(s.viewer)(`/asset-register/${press.id}`);
    expect(got.status).toBe(200);
    const detail = (await got.json()) as {
      path: { code: string }[];
      properties: unknown[];
    };
    expect(detail.path.map((entry) => entry.code)).toEqual(["P1", "P1-L2"]);
    expect(detail.properties).toEqual([{ key: "Serial", value: "SN-1" }]);

    const siteDetail = (await (
      await s.as(s.admin)(`/asset-register/${site.id}`)
    ).json()) as { children: { code: string }[] };
    expect(siteDetail.children.map((child) => child.code)).toEqual(["P1-L2"]);

    const updated = await s.as(s.member)(
      `/asset-register/${press.id}`,
      json("PATCH", { status: "out_of_service", name: "Press 4 (old)" }),
    );
    expect(updated.status, await updated.clone().text()).toBe(200);
    expect(await updated.json()).toMatchObject({
      status: "out_of_service",
      name: "Press 4 (old)",
    });

    const list = await s.as(s.viewer)(
      `/asset-register/workspace/${s.workspace.id}?kind=location`,
    );
    const listed = (await list.json()) as { items: Item[] };
    expect(listed.items.map((item) => item.code)).toEqual(["P1-L2", "P1"]);

    // Deleting a location moves what it held to the top level.
    const removed = await s.as(s.admin)(`/asset-register/${line.id}`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    const after = (await (
      await s.as(s.admin)(`/asset-register/${press.id}`)
    ).json()) as Item;
    expect(after.parentId).toBeNull();
  });

  it("keeps codes unique per workspace, ignoring case", async () => {
    const s = await scene();
    await s.createOk({ name: "Forklift 7", code: "FL-07" });
    const clash = await s.create(s.admin, { name: "Other", code: "fl-07" });
    expect(clash.status).toBe(409);

    const bad = await s.create(s.admin, { name: "Bad", code: "has space" });
    expect(bad.status).toBe(400);

    // Another workspace may reuse it.
    const other = await createWorkspaceMember({ role: "admin" });
    mockAuthenticatedSession(other.user);
    const elsewhere = await s.app.request(
      "/api/asset-register",
      json("POST", {
        workspaceId: other.workspace.id,
        kind: "asset",
        name: "Forklift 7",
        code: "FL-07",
      }),
    );
    expect(elsewhere.status).toBe(200);
  });

  it("refuses an asset as a parent, loops and too-deep trees", async () => {
    const s = await scene();
    const press = await s.createOk({ name: "Press", code: "PR" });
    const underAsset = await s.create(s.admin, {
      name: "Bolt",
      code: "B1",
      parentId: press.id,
    });
    expect(underAsset.status).toBe(400);

    let parent: Item | null = null;
    const chain: Item[] = [];
    for (let level = 1; level <= 5; level++) {
      parent = await s.createOk({
        kind: "location",
        name: `Level ${level}`,
        code: `L${level}`,
        parentId: parent?.id ?? null,
      });
      chain.push(parent);
    }
    const tooDeep = await s.create(s.admin, {
      name: "Deep",
      code: "L6",
      parentId: parent?.id,
    });
    expect(tooDeep.status).toBe(400);

    const loop = await s.as(s.admin)(
      `/asset-register/${chain[0]?.id}`,
      json("PATCH", { parentId: chain[2]?.id }),
    );
    expect(loop.status).toBe(400);

    const toAsset = await s.as(s.admin)(
      `/asset-register/${chain[0]?.id}`,
      json("PATCH", { kind: "asset" }),
    );
    expect(toAsset.status).toBe(400);
  });
});

describe("asset permissions", () => {
  it("lets viewers read, members edit and admins delete", async () => {
    const s = await scene();
    const item = await s.createOk({ name: "Dock door 12", code: "DD-12" });

    expect((await s.create(s.viewer, { name: "X", code: "X1" })).status).toBe(
      403,
    );
    expect((await s.create(s.member, { name: "Y", code: "Y1" })).status).toBe(
      200,
    );
    const viewerEdit = await s.as(s.viewer)(
      `/asset-register/${item.id}`,
      json("PATCH", { name: "Nope" }),
    );
    expect(viewerEdit.status).toBe(403);
    const memberDelete = await s.as(s.member)(`/asset-register/${item.id}`, {
      method: "DELETE",
    });
    expect(memberDelete.status).toBe(403);

    // Someone outside the workspace can't tell the item exists.
    const outside = await s.as(s.outsider)(`/asset-register/${item.id}`);
    expect(outside.status).toBe(404);
    const outsideList = await s.as(s.outsider)(
      `/asset-register/workspace/${s.workspace.id}`,
    );
    expect(outsideList.status).toBe(403);
  });

  it("needs the asset area on a custom-scoped API key", async () => {
    const s = await scene();
    const without = await createApiKey(s.admin, {
      task: ["read"],
      "margaya:access": ["custom"],
    });
    mockAnonymousSession();
    const refused = await s.app.request(
      `/api/asset-register/workspace/${s.workspace.id}`,
      { headers: without.headers },
    );
    expect(refused.status).toBe(403);

    const reader = await createApiKey(s.admin, {
      asset: ["read"],
      "margaya:access": ["custom"],
    });
    mockAnonymousSession();
    const allowed = await s.app.request(
      `/api/asset-register/workspace/${s.workspace.id}`,
      { headers: reader.headers },
    );
    expect(allowed.status, await allowed.clone().text()).toBe(200);
  });
});

describe("restricted projects on items", () => {
  it("leaves out projects the caller can't see and keeps them on save", async () => {
    const s = await scene();
    const jig = await s.createOk({
      name: "Jig",
      code: "JIG",
      projectIds: [s.project.id, s.secret.id],
    });
    const stored = async () =>
      (
        await db
          .select({ projectIds: registerItemTable.projectIds })
          .from(registerItemTable)
          .where(eq(registerItemTable.id, jig.id))
      )[0]?.projectIds;
    type WithProjects = { projectIds: string[] };

    // The admin sees both.
    const adminView = (await (
      await s.as(s.admin)(`/asset-register/${jig.id}`)
    ).json()) as WithProjects;
    expect(adminView.projectIds.sort()).toEqual(
      [s.project.id, s.secret.id].sort(),
    );

    // The member is outside the restricted project: it never shows.
    const got = (await (
      await s.as(s.member)(`/asset-register/${jig.id}`)
    ).json()) as WithProjects;
    expect(got.projectIds).toEqual([s.project.id]);
    const listed = (await (
      await s.as(s.member)(`/asset-register/workspace/${s.workspace.id}`)
    ).json()) as { items: (Item & WithProjects)[] };
    expect(listed.items.find((item) => item.id === jig.id)?.projectIds).toEqual(
      [s.project.id],
    );

    // Saving keeps the hidden project, in the response and in the database.
    const renamed = await s.as(s.member)(
      `/asset-register/${jig.id}`,
      json("PATCH", { name: "Jig 2" }),
    );
    expect(renamed.status, await renamed.clone().text()).toBe(200);
    expect(((await renamed.json()) as WithProjects).projectIds).toEqual([
      s.project.id,
    ]);
    const cleared = await s.as(s.member)(
      `/asset-register/${jig.id}`,
      json("PATCH", { projectIds: [] }),
    );
    expect(cleared.status, await cleared.clone().text()).toBe(200);
    expect(((await cleared.json()) as WithProjects).projectIds).toEqual([]);
    expect(await stored()).toEqual([s.secret.id]);
    const restored = await s.as(s.member)(
      `/asset-register/${jig.id}`,
      json("PATCH", { projectIds: [s.project.id] }),
    );
    expect(restored.status).toBe(200);
    expect((await stored())?.sort()).toEqual(
      [s.project.id, s.secret.id].sort(),
    );

    // Naming a project the member can't see reads as a missing project.
    const guessed = await s.as(s.member)(
      `/asset-register/${jig.id}`,
      json("PATCH", { projectIds: [s.project.id, s.secret.id] }),
    );
    expect(guessed.status).toBe(200);
    const created = await s.create(s.member, {
      name: "Other",
      code: "OT-1",
      projectIds: [s.secret.id],
    });
    expect(created.status).toBe(400);
    const plain = await s.createOk({ name: "Plain", code: "PL-1" });
    const limited = await s.as(s.member)(
      `/asset-register/${plain.id}`,
      json("PATCH", { projectIds: [s.secret.id] }),
    );
    expect(limited.status).toBe(400);
  });
});

describe("task links", () => {
  it("links tasks, records history and hides restricted projects", async () => {
    const s = await scene();
    const press = await s.createOk({ name: "Press 4", code: "PR-04" });
    const open = await s.insertTask(s.project.id, "Oil leak");
    const done = await s.insertTask(s.project.id, "Replace guard", {
      status: "done",
      columnId: s.columns.done.id,
    });
    const hidden = await s.insertTask(s.secret.id, "Secret repair");

    for (const task of [open, done]) {
      const linked = await s.as(s.member)(
        `/asset-register/task/${task.id}`,
        json("PUT", { assetIds: [press.id] }),
      );
      expect(linked.status, await linked.clone().text()).toBe(200);
    }
    // The admin sees the restricted project and links its task too.
    const linkedHidden = await s.as(s.admin)(
      `/asset-register/task/${hidden.id}`,
      json("PUT", { assetIds: [press.id] }),
    );
    expect(linkedHidden.status).toBe(200);

    const taskItems = (await (
      await s.as(s.viewer)(`/asset-register/task/${open.id}`)
    ).json()) as { items: Item[] };
    expect(taskItems.items.map((item) => item.code)).toEqual(["PR-04"]);

    // The member is not in the restricted project: its task never shows.
    const history = (await (
      await s.as(s.member)(`/asset-register/${press.id}/history`)
    ).json()) as {
      tasks: { id: string; state: string }[];
      openTaskCount: number;
    };
    expect(history.tasks.map((task) => [task.id, task.state])).toEqual([
      [open.id, "open"],
      [done.id, "done"],
    ]);
    expect(history.openTaskCount).toBe(1);
    const adminHistory = (await (
      await s.as(s.admin)(`/asset-register/${press.id}/history`)
    ).json()) as { tasks: unknown[] };
    expect(adminHistory.tasks).toHaveLength(3);

    const listed = await s.as(s.member)(
      `/asset-register/workspace/${s.workspace.id}`,
    );
    expect(listed.status, await listed.clone().text()).toBe(200);
    const list = (await listed.json()) as {
      items: { openTaskCount: number }[];
    };
    expect(list.items[0]?.openTaskCount).toBe(1);

    // The hidden task's links read as a missing task.
    const peek = await s.as(s.member)(`/asset-register/task/${hidden.id}`);
    expect(peek.status).toBe(404);
    const write = await s.as(s.member)(
      `/asset-register/task/${hidden.id}`,
      json("PUT", { assetIds: [] }),
    );
    expect(write.status).toBe(404);

    // Linking writes task history.
    const activity = await db
      .select({ type: schema.activityTable.type })
      .from(schema.activityTable)
      .where(
        and(
          eq(schema.activityTable.taskId, open.id),
          eq(schema.activityTable.type, "asset_linked"),
        ),
      );
    expect(activity).toHaveLength(1);

    // Viewers can't change links.
    const viewerLink = await s.as(s.viewer)(
      `/asset-register/task/${open.id}`,
      json("PUT", { assetIds: [] }),
    );
    expect(viewerLink.status).toBe(403);
  });

  it("refuses items of another workspace or limited to other projects", async () => {
    const s = await scene();
    const task = await s.insertTask(s.project.id, "Check");
    const limited = await s.createOk({
      name: "Secret jig",
      code: "JIG",
      projectIds: [s.secret.id],
    });
    const refused = await s.as(s.admin)(
      `/asset-register/task/${task.id}`,
      json("PUT", { assetIds: [limited.id] }),
    );
    expect(refused.status).toBe(400);

    const other = await createWorkspaceMember({ role: "admin" });
    mockAuthenticatedSession(other.user);
    const foreign = (await (
      await s.app.request(
        "/api/asset-register",
        json("POST", {
          workspaceId: other.workspace.id,
          kind: "asset",
          name: "Theirs",
          code: "T1",
        }),
      )
    ).json()) as Item;
    const cross = await s.as(s.admin)(
      `/asset-register/task/${task.id}`,
      json("PUT", { assetIds: [foreign.id] }),
    );
    expect(cross.status).toBe(400);
  });

  it("filters and groups the task query by asset", async () => {
    const s = await scene();
    const press = await s.createOk({ name: "Press 4", code: "PR-04" });
    const dock = await s.createOk({
      kind: "location",
      name: "Dock",
      code: "DK",
    });
    const a = await s.insertTask(s.project.id, "A");
    const b = await s.insertTask(s.project.id, "B");
    await s.insertTask(s.project.id, "C");
    await s.as(s.admin)(
      `/asset-register/task/${a.id}`,
      json("PUT", { assetIds: [press.id, dock.id] }),
    );
    await s.as(s.admin)(
      `/asset-register/task/${b.id}`,
      json("PUT", { assetIds: [dock.id] }),
    );

    const filtered = await s.as(s.member)(
      "/task-query",
      json("POST", {
        workspaceId: s.workspace.id,
        filters: {
          op: "and",
          children: [{ key: "asset", operator: "in", values: [press.id] }],
        },
        mode: "ids",
      }),
    );
    expect(filtered.status, await filtered.clone().text()).toBe(200);
    expect(((await filtered.json()) as { ids: string[] }).ids).toEqual([a.id]);

    const grouped = await s.as(s.member)(
      "/task-query",
      json("POST", {
        workspaceId: s.workspace.id,
        scope: { projectIds: [s.project.id] },
        display: { groupBy: "asset" },
      }),
    );
    expect(grouped.status, await grouped.clone().text()).toBe(200);
    const body = (await grouped.json()) as {
      groups: { key: string; count: number }[];
      meta: { assets?: { id: string; code: string }[] };
    };
    expect(body.groups.map((group) => [group.key, group.count])).toEqual([
      [dock.id, 2],
      [press.id, 1],
      ["none", 1],
    ]);
    expect(body.meta.assets?.map((asset) => asset.code).sort()).toEqual([
      "DK",
      "PR-04",
    ]);
  });
});

describe("inspection runs", () => {
  it("record the asset inspected, carry it to repeats and list on the asset", async () => {
    const s = await scene();
    await db
      .update(schema.projectTable)
      .set({ inspectionsEnabled: true })
      .where(eq(schema.projectTable.id, s.project.id));
    const truck = await s.createOk({ name: "Truck 7", code: "TR-07" });
    const elsewhere = await s.createOk({
      name: "Secret jig",
      code: "JIG",
      projectIds: [s.secret.id],
    });
    const checklistResponse = await s.as(s.admin)(
      `/inspection/project/${s.project.id}/checklists`,
      json("POST", {
        name: "Truck check",
        sections: [
          {
            id: "main",
            title: "Main",
            items: [{ id: "horn", kind: "pass_fail", label: "Horn" }],
          },
        ],
      }),
    );
    expect(
      checklistResponse.status,
      await checklistResponse.clone().text(),
    ).toBe(200);
    const checklist = (await checklistResponse.json()) as { id: string };
    const task = await s.insertTask(s.project.id, "Pre-shift check");

    // An item limited to another project is refused.
    const refused = await s.as(s.member)(
      `/inspection/task/${task.id}`,
      json("POST", { checklistId: checklist.id, assetId: elsewhere.id }),
    );
    expect(refused.status).toBe(400);

    const created = await s.as(s.member)(
      `/inspection/task/${task.id}`,
      json("POST", { checklistId: checklist.id, assetId: truck.id }),
    );
    expect(created.status, await created.clone().text()).toBe(200);
    const run = (await created.json()) as {
      id: string;
      asset: { id: string; code: string } | null;
    };
    expect(run.asset).toMatchObject({ id: truck.id, code: "TR-07" });

    // Starting may change it; null clears it.
    const started = await s.as(s.member)(
      `/inspection/run/${run.id}/start`,
      json("POST", { assetId: null }),
    );
    expect(started.status, await started.clone().text()).toBe(200);
    expect(((await started.json()) as { asset: unknown }).asset).toBeNull();
    await db
      .update(inspectionRunTable)
      .set({ assetId: truck.id })
      .where(eq(inspectionRunTable.id, run.id));

    // The asset page lists the run although the task isn't linked to it.
    const history = (await (
      await s.as(s.member)(`/asset-register/${truck.id}/history`)
    ).json()) as { inspections: { id: string }[]; tasks: unknown[] };
    expect(history.inspections.map((entry) => entry.id)).toEqual([run.id]);
    expect(history.tasks).toHaveLength(0);

    // Deleting the asset keeps the run, without the asset.
    const removed = await s.as(s.admin)(`/asset-register/${truck.id}`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    const [after] = await db
      .select({ assetId: inspectionRunTable.assetId })
      .from(inspectionRunTable)
      .where(eq(inspectionRunTable.id, run.id));
    expect(after?.assetId).toBeNull();
  });
});

describe("inspection runs without asset rights", () => {
  it("hide the asset without asset:read and need asset:update to set it", async () => {
    const s = await scene();
    await db
      .update(schema.projectTable)
      .set({ inspectionsEnabled: true })
      .where(eq(schema.projectTable.id, s.project.id));
    const truck = await s.createOk({ name: "Truck 7", code: "TR-07" });
    // An inspector role: works on tasks, no asset right at all.
    const inspector = await addWorkspaceMember(s.workspace.id, "inspector");
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId: s.workspace.id,
      role: "inspector",
      permission: JSON.stringify({
        workspace: ["read"],
        project: ["read"],
        task: ["create", "read", "update"],
      }),
    });
    const checklist = (await (
      await s.as(s.admin)(
        `/inspection/project/${s.project.id}/checklists`,
        json("POST", {
          name: "Truck check",
          sections: [
            {
              id: "main",
              title: "Main",
              items: [{ id: "horn", kind: "pass_fail", label: "Horn" }],
            },
          ],
        }),
      )
    ).json()) as { id: string };
    const task = await s.insertTask(s.project.id, "Pre-shift check");
    const addRun = async (body: Record<string, unknown>, user = s.admin) =>
      s.as(user)(
        `/inspection/task/${task.id}`,
        json("POST", { checklistId: checklist.id, ...body }),
      );
    type Run = {
      id: string;
      location: string | null;
      asset: { code: string } | null;
    };

    const made = await addRun({ assetId: truck.id, location: "Bay 3" });
    expect(made.status, await made.clone().text()).toBe(200);
    const run = (await made.json()) as Run;
    expect(run.asset?.code).toBe("TR-07");

    // The inspector sees the run and its location, not the register item.
    const detail = (await (
      await s.as(inspector)(`/inspection/run/${run.id}`)
    ).json()) as Run;
    expect(detail).toMatchObject({ location: "Bay 3", asset: null });
    const onTask = (await (
      await s.as(inspector)(`/inspection/task/${task.id}`)
    ).json()) as { runs: Run[] };
    expect(onTask.runs.map((entry) => entry.asset)).toEqual([null]);
    const listed = (await (
      await s.as(inspector)(`/inspection/project/${s.project.id}/runs`)
    ).json()) as { runs: Run[] };
    expect(listed.runs.map((entry) => entry.asset)).toEqual([null]);
    const csv = await (
      await s.as(inspector)(`/inspection/project/${s.project.id}/runs/export`)
    ).text();
    expect(csv).toContain("Bay 3");
    expect(csv).not.toContain("TR-07");
    // A viewer reads the register and still sees it.
    const viewerList = (await (
      await s.as(s.viewer)(`/inspection/project/${s.project.id}/runs`)
    ).json()) as { runs: Run[] };
    expect(viewerList.runs[0]?.asset?.code).toBe("TR-07");

    // Setting, changing or clearing the asset needs asset:update.
    expect((await addRun({ assetId: truck.id }, inspector)).status).toBe(403);
    // Unless the task links it: they only say which machine it was.
    await db.insert(taskRegisterItemTable).values({
      taskId: task.id,
      registerItemId: truck.id,
    });
    const named = await addRun({ assetId: truck.id }, inspector);
    expect(named.status, await named.clone().text()).toBe(200);
    const [namedRow] = await db
      .select({ assetId: inspectionRunTable.assetId })
      .from(inspectionRunTable)
      .where(eq(inspectionRunTable.id, ((await named.json()) as Run).id));
    expect(namedRow?.assetId).toBe(truck.id);
    await db
      .delete(taskRegisterItemTable)
      .where(eq(taskRegisterItemTable.taskId, task.id));
    const plain = await addRun({ assetId: null }, inspector);
    expect(plain.status, await plain.clone().text()).toBe(200);
    const cleared = await s.as(inspector)(
      `/inspection/run/${run.id}/start`,
      json("POST", { assetId: null }),
    );
    expect(cleared.status).toBe(403);
    // Starting without touching it keeps the asset.
    const started = await s.as(inspector)(
      `/inspection/run/${run.id}/start`,
      json("POST", { location: "Bay 4" }),
    );
    expect(started.status, await started.clone().text()).toBe(200);
    const [after] = await db
      .select({ assetId: inspectionRunTable.assetId })
      .from(inspectionRunTable)
      .where(eq(inspectionRunTable.id, run.id));
    expect(after?.assetId).toBe(truck.id);
  });
});

describe("report-a-problem labels", () => {
  it("links a public request to the label's asset", async () => {
    const s = await scene();
    await db
      .update(schema.projectTable)
      .set({ intakeEnabled: true })
      .where(eq(schema.projectTable.id, s.project.id));
    const saved = await s.as(s.admin)(
      `/intake-form/project/${s.project.id}`,
      json("PUT", { enabled: true, emailField: "optional" }),
    );
    expect(saved.status, await saved.clone().text()).toBe(200);
    const token =
      ((await saved.json()) as { path: string }).path.split("/").pop() ?? "";
    const press = await s.createOk({ name: "Press 4", code: "PR-04" });

    const made = await s.as(s.admin)(
      "/asset-register/report-links",
      json("POST", { projectId: s.project.id, assetIds: [press.id] }),
    );
    expect(made.status, await made.clone().text()).toBe(200);
    const links = (await made.json()) as {
      formEnabled: boolean;
      links: { presetId: string; path: string }[];
    };
    expect(links.formEnabled).toBe(true);
    const presetId = links.links[0]?.presetId ?? "";
    expect(links.links[0]?.path).toBe(
      `/request-form/${token}?preset=${presetId}`,
    );

    // Asking again reuses the link.
    const again = (await (
      await s.as(s.admin)(
        "/asset-register/report-links",
        json("POST", { projectId: s.project.id, assetIds: [press.id] }),
      )
    ).json()) as { links: { presetId: string }[] };
    expect(again.links[0]?.presetId).toBe(presetId);

    // Members lack project:share.
    const memberTry = await s.as(s.member)(
      "/asset-register/report-links",
      json("POST", { projectId: s.project.id, assetIds: [press.id] }),
    );
    expect(memberTry.status).toBe(403);

    mockAnonymousSession();
    const form = await s.app.request(
      `/api/public-form/${token}?preset=${presetId}`,
    );
    expect(
      ((await form.json()) as { preset: { name: string } }).preset.name,
    ).toBe("PR-04 · Press 4");
    mockAnonymousSession();
    const sent = await s.app.request(
      `/api/public-form/${token}`,
      json("POST", {
        title: "Hydraulic leak",
        preset: presetId,
        elapsedMs: 5000,
      }),
    );
    expect(sent.status, await sent.clone().text()).toBe(200);

    const [task] = await db
      .select({ id: schema.taskTable.id })
      .from(schema.taskTable)
      .where(eq(schema.taskTable.title, "Hydraulic leak"));
    const links2 = await db
      .select()
      .from(taskRegisterItemTable)
      .where(eq(taskRegisterItemTable.taskId, task?.id ?? ""));
    expect(links2.map((link) => link.registerItemId)).toEqual([press.id]);

    const history = (await (
      await s.as(s.admin)(`/asset-register/${press.id}/history`)
    ).json()) as { requests: { title: string }[]; tasks: unknown[] };
    expect(history.requests.map((request) => request.title)).toEqual([
      "Hydraulic leak",
    ]);
    // A request waiting in triage is not yet a task on the asset.
    expect(history.tasks).toEqual([]);
  });
});

describe("CSV import and export", () => {
  it("reports every problem and writes nothing until the file is clean", async () => {
    const s = await scene();
    await s.createOk({ name: "Press 4", code: "PR-04" });
    const csv = [
      "code,name,kind,parent_code,status,external_ref",
      "P1,Plant 1,location,,,",
      "L2,Line 2,location,P1,,",
      "PR-04,Press 4 renamed,asset,L2,out of service,EQ-4",
      "BAD CODE,Nope,asset,,,",
      "X1,Under asset,asset,PR-04,,",
      "X2,Ghost parent,asset,NOPE,,",
      "X3,Wrong kind,robot,,,",
      "L2,Duplicate,location,,,",
    ].join("\n");
    const checked = await s.as(s.admin)(
      `/asset-register/workspace/${s.workspace.id}/import`,
      json("POST", { csv }),
    );
    expect(checked.status, await checked.clone().text()).toBe(200);
    const report = (await checked.json()) as {
      applied: boolean;
      problems: { row: number }[];
    };
    expect(report.applied).toBe(false);
    expect(report.problems.map((problem) => problem.row)).toEqual([
      5, 6, 7, 8, 9,
    ]);
    const count = await db.select().from(registerItemTable);
    expect(count).toHaveLength(1);

    const clean = csv.split("\n").slice(0, 4).join("\n");
    const dry = (await (
      await s.as(s.admin)(
        `/asset-register/workspace/${s.workspace.id}/import`,
        json("POST", { csv: clean, dryRun: true }),
      )
    ).json()) as { created: number; updated: number; applied: boolean };
    expect(dry).toMatchObject({ created: 2, updated: 1, applied: false });

    const applied = (await (
      await s.as(s.admin)(
        `/asset-register/workspace/${s.workspace.id}/import`,
        json("POST", { csv: clean }),
      )
    ).json()) as { applied: boolean };
    expect(applied.applied).toBe(true);
    const [press] = await db
      .select()
      .from(registerItemTable)
      .where(eq(registerItemTable.code, "PR-04"));
    expect(press).toMatchObject({
      name: "Press 4 renamed",
      status: "out_of_service",
      externalRef: "EQ-4",
    });
    expect(press?.parentId).not.toBeNull();

    // Members hold asset:update, so their file may change existing items;
    // viewers may not import at all.
    const memberUpdate = (await (
      await s.as(s.member)(
        `/asset-register/workspace/${s.workspace.id}/import`,
        json("POST", { csv: "code,name\nPR-04,Press 4 renamed" }),
      )
    ).json()) as { applied: boolean; updated: number };
    expect(memberUpdate).toMatchObject({ applied: true, updated: 1 });
    const viewerImport = await s.as(s.viewer)(
      `/asset-register/workspace/${s.workspace.id}/import`,
      json("POST", { csv: "code,name\nNEW-1,New" }),
    );
    expect(viewerImport.status).toBe(403);

    const exported = await s.as(s.viewer)(
      `/asset-register/workspace/${s.workspace.id}/export`,
    );
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-type")).toContain("text/csv");
    const text = await exported.text();
    expect(text).toContain('"PR-04","Press 4 renamed","asset","L2"');
  });
});
