import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  machineSourceTable,
  taskTable,
  workCenterTable,
  workOrderTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { registerAppDisableGuard } from "../../apps/api/src/workspace-app/registry";
import { appsForKind } from "../../packages/apps/src";
import { mockAuthenticatedSession } from "./helpers/auth";
import { json } from "./helpers/cycles";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import {
  authPost,
  resetInstanceState,
  signUpWithSession,
  unlockSignUpSettings,
} from "./helpers/instance-admin";
import { productionScene } from "./helpers/production";

// The workspace type (lane S, wave 7): checked on create and update, the
// starting apps per type, the switch with its preview (nothing deleted),
// old workspaces staying "both", and the plant dashboard's counts.

type User = typeof schema.userTable.$inferSelect;

const asUser = (user: User) => {
  const { app } = createApp();
  return (path: string, init?: RequestInit): Promise<Response> => {
    mockAuthenticatedSession(user);
    return app.request(`/api${path}`, init);
  };
};

async function enabledApps(workspaceId: string) {
  const rows = await db
    .select({ appKey: workspaceAppTable.appKey })
    .from(workspaceAppTable)
    .where(
      and(
        eq(workspaceAppTable.workspaceId, workspaceId),
        eq(workspaceAppTable.enabled, true),
      ),
    );
  return rows.map((row) => row.appKey).sort();
}

async function kindOf(workspaceId: string) {
  const [row] = await db
    .select({ kind: workspaceTable.kind })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId));
  return row?.kind;
}

describe("creating a workspace through Better Auth", () => {
  beforeEach(async () => {
    await resetInstanceState();
    unlockSignUpSettings();
  });

  const create = async (body: Record<string, unknown>) => {
    const { app } = createApp();
    const owner = await signUpWithSession(
      app,
      `s-${Math.random()}@example.com`,
    );
    const response = await authPost(app, "/organization/create", body, {
      cookie: owner.cookie,
    });
    return { response, app, owner };
  };

  it("starts a manufacturing workspace with every shipped app on", async () => {
    const { response } = await create({
      name: "S Plant",
      slug: "s-plant",
      kind: "manufacturing",
    });
    expect(response.status).toBe(200);
    const { id, kind } = (await response.json()) as {
      id: string;
      kind: string;
    };
    expect(kind).toBe("manufacturing");
    expect(await kindOf(id)).toBe("manufacturing");
    expect(await enabledApps(id)).toEqual(
      [...appsForKind("manufacturing")].sort(),
    );
  });

  it("starts a projects workspace with no apps", async () => {
    const { response } = await create({
      name: "S Team",
      slug: "s-team",
      kind: "projects",
    });
    expect(response.status).toBe(200);
    const { id } = (await response.json()) as { id: string };
    expect(await kindOf(id)).toBe("projects");
    expect(await enabledApps(id)).toEqual([]);
  });

  it("starts a both workspace with the plant apps on", async () => {
    const { response } = await create({
      name: "S Both",
      slug: "s-both",
      kind: "both",
    });
    const { id } = (await response.json()) as { id: string };
    expect(await kindOf(id)).toBe("both");
    expect(await enabledApps(id)).toEqual([...appsForKind("both")].sort());
  });

  it("keeps the old behaviour without a type: both, no apps switched", async () => {
    const { response } = await create({ name: "S Old", slug: "s-old" });
    expect(response.status).toBe(200);
    const { id } = (await response.json()) as { id: string };
    expect(await kindOf(id)).toBe("both");
    expect(await enabledApps(id)).toEqual([]);
  });

  it("refuses an unknown type and makes nothing", async () => {
    const { response } = await create({
      name: "S Bad",
      slug: "s-bad",
      kind: "factory",
    });
    expect(response.status).toBe(400);
    const rows = await db
      .select({ id: workspaceTable.id })
      .from(workspaceTable)
      .where(eq(workspaceTable.slug, "s-bad"));
    expect(rows).toEqual([]);
  });

  it("refuses changing the type through the profile update, allows repeating it", async () => {
    const { response, app, owner } = await create({
      name: "S Upd",
      slug: "s-upd",
      kind: "projects",
    });
    const { id } = (await response.json()) as { id: string };
    const update = (data: Record<string, unknown>) =>
      authPost(
        app,
        "/organization/update",
        { organizationId: id, data },
        { cookie: owner.cookie },
      );
    expect((await update({ kind: "manufacturing" })).status).toBe(400);
    expect((await update({ kind: "factory" })).status).toBe(400);
    expect(await kindOf(id)).toBe("projects");
    expect((await update({ kind: "projects", name: "S Upd 2" })).status).toBe(
      200,
    );
  });
});

describe("the type switch", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  async function scene() {
    const { user: admin, workspace } = await createWorkspaceMember({
      role: "admin",
    });
    const member = await addWorkspaceMember(workspace.id, "member");
    const viewer = await addWorkspaceMember(workspace.id, "viewer");
    const { user: outsider } = await createWorkspaceMember({ role: "admin" });
    return {
      workspaceId: workspace.id,
      admin: asUser(admin),
      member: asUser(member),
      viewer: asUser(viewer),
      outsider: asUser(outsider),
    };
  }

  it("keeps an old workspace as both, with its apps as they were", async () => {
    const s = await scene();
    const read = await s.viewer(`/workspace/${s.workspaceId}/kind`);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ kind: "both" });
    const settings = await s.viewer(`/workspace/${s.workspaceId}/settings`);
    expect(((await settings.json()) as { kind: string }).kind).toBe("both");
    expect(await enabledApps(s.workspaceId)).toEqual([]);
  });

  it("previews without changing anything, and only for admins", async () => {
    const s = await scene();
    await db.insert(workspaceAppTable).values(
      ["items", "inventory", "costing"].map((appKey) => ({
        workspaceId: s.workspaceId,
        appKey: appKey as "items",
        enabled: true,
      })),
    );
    const path = `/workspace/${s.workspaceId}/kind/preview?kind=projects`;
    expect((await s.member(path)).status).toBe(403);
    expect((await s.outsider(path)).status).toBe(403);
    expect(
      (await s.admin(`/workspace/${s.workspaceId}/kind/preview?kind=x`)).status,
    ).toBe(400);
    const preview = await s.admin(path);
    expect(preview.status).toBe(200);
    expect(await preview.json()).toEqual({
      from: "both",
      to: "projects",
      turnOn: [],
      // Dependents first; Costing prices project time too, so it stays.
      turnOff: ["inventory", "items"],
      kept: [],
    });
    expect(await kindOf(s.workspaceId)).toBe("both");
    expect(await enabledApps(s.workspaceId)).toEqual([
      "costing",
      "inventory",
      "items",
    ]);
  });

  it("switches to projects (apps hidden, rows kept) and back", async () => {
    const s = await scene();
    await db.insert(workspaceAppTable).values(
      ["items", "production", "costing"].map((appKey) => ({
        workspaceId: s.workspaceId,
        appKey: appKey as "items",
        enabled: true,
      })),
    );
    const put = (kind: string) =>
      s.admin(`/workspace/${s.workspaceId}/kind`, json("PUT", { kind }));
    expect(
      (
        await s.member(
          `/workspace/${s.workspaceId}/kind`,
          json("PUT", { kind: "projects" }),
        )
      ).status,
    ).toBe(403);

    const toProjects = await put("projects");
    expect(toProjects.status).toBe(200);
    expect(await toProjects.json()).toMatchObject({
      kind: "projects",
      turnOff: ["production", "items"],
    });
    expect(await kindOf(s.workspaceId)).toBe("projects");
    expect(await enabledApps(s.workspaceId)).toEqual(["costing"]);
    // Hidden, never deleted: the rows stay, switched off.
    const rows = await db
      .select({ appKey: workspaceAppTable.appKey })
      .from(workspaceAppTable)
      .where(eq(workspaceAppTable.workspaceId, s.workspaceId));
    expect(rows.map((row) => row.appKey).sort()).toEqual([
      "costing",
      "items",
      "production",
    ]);

    // The same type again changes nothing.
    expect(await (await put("projects")).json()).toMatchObject({
      turnOn: [],
      turnOff: [],
    });

    const toPlant = await put("manufacturing");
    expect(toPlant.status).toBe(200);
    expect(await kindOf(s.workspaceId)).toBe("manufacturing");
    expect(await enabledApps(s.workspaceId)).toEqual(
      [...appsForKind("manufacturing")].sort(),
    );

    // Between manufacturing and both the apps stay as chosen.
    await s.admin(
      `/workspace/${s.workspaceId}/apps/people`,
      json("PUT", { enabled: false }),
    );
    const toBoth = await put("both");
    expect(await toBoth.json()).toMatchObject({ turnOn: [], turnOff: [] });
    expect(await enabledApps(s.workspaceId)).not.toContain("people");
  });

  it("keeps an app its own guard holds on, with the apps it needs", async () => {
    const s = await scene();
    await db.insert(workspaceAppTable).values(
      ["items", "production", "scheduling", "quality"].map((appKey) => ({
        workspaceId: s.workspaceId,
        appKey: appKey as "items",
        enabled: true,
      })),
    );
    registerAppDisableGuard("scheduling", async () => "S: still planning.");
    try {
      const response = await s.admin(
        `/workspace/${s.workspaceId}/kind`,
        json("PUT", { kind: "projects" }),
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        turnOff: string[];
        kept: { key: string; reason?: string; neededBy?: string }[];
      };
      expect(body.kept).toEqual([
        { key: "scheduling", reason: "S: still planning." },
        { key: "production", neededBy: "scheduling" },
        { key: "items", neededBy: "production" },
      ]);
      expect(body.turnOff).toEqual(["quality"]);
      expect(await enabledApps(s.workspaceId)).toEqual([
        "items",
        "production",
        "scheduling",
      ]);
    } finally {
      registerAppDisableGuard("scheduling", async () => null);
    }
  });
});

describe("the plant dashboard", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("counts open work orders due and late, leaving out hidden projects and finished orders", async () => {
    const s = await productionScene({ apps: ["maintenance"] });
    const member = await addWorkspaceMember(s.workspaceId, "member");
    const { project: secret } = await createProjectFixture({
      workspaceId: s.workspaceId,
      name: "S secret",
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, secret.id));
    const [today] = await db
      .execute<{ d: string }>("select current_date::text as d" as never)
      .then((result) => (result as unknown as { rows: { d: string }[] }).rows);
    const day = (offset: number) => {
      const date = new Date(`${today?.d}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + offset);
      return date.toISOString().slice(0, 10);
    };
    let number = 0;
    const order = async (
      projectId: string,
      dueDate: string,
      status: "released" | "closed" = "released",
    ) => {
      number += 1;
      const [task] = await db
        .insert(taskTable)
        .values({ projectId, title: `S WO ${number}`, number, status: "to-do" })
        .returning();
      await db.insert(workOrderTable).values({
        workspaceId: s.workspaceId,
        number: `S-WO-${number}`,
        taskId: task?.id ?? "",
        itemId: s.itemId,
        quantity: "1",
        status,
        dueDate,
      });
    };
    await order(s.project.id, day(0));
    await order(s.project.id, day(-2));
    await order(s.project.id, day(-3), "closed");
    await order(s.project.id, day(4));
    await order(secret.id, day(-1));

    const [center] = await db
      .insert(workCenterTable)
      .values({ workspaceId: s.workspaceId, name: "S saw" })
      .returning();
    await db.insert(machineSourceTable).values({
      workspaceId: s.workspaceId,
      workCenterId: center?.id ?? "",
      name: "S sensor",
      keyHash: `s-hash-${Math.random()}`,
      keyPrefix: "s",
      state: "down",
    });

    const read = (as: User) =>
      asUser(as)(`/home/plant?workspaceId=${s.workspaceId}`);
    const mine = (await (await read(member)).json()) as Record<string, unknown>;
    expect(mine).toMatchObject({
      workOrders: { dueToday: 1, late: 1 },
      machinesDown: { count: 1 },
      // Apps that are off.
      stockBelow: null,
      openNcrs: null,
      salesToShip: null,
      deliveriesDue: null,
    });
    // The owner also sees the restricted project's order.
    const owner = (await (await read(s.user)).json()) as {
      workOrders: { late: number };
    };
    expect(owner.workOrders.late).toBe(2);
  });

  it("leaves out tiles the person may not read, and refuses outsiders", async () => {
    const s = await productionScene({ apps: ["maintenance"] });
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "s-fitter",
      permission: JSON.stringify({
        workspace: ["read"],
        project: ["read"],
        maintenance: ["read"],
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const fitter = await addWorkspaceMember(s.workspaceId, "s-fitter");
    const body = (await (
      await asUser(fitter)(`/home/plant?workspaceId=${s.workspaceId}`)
    ).json()) as Record<string, unknown>;
    expect(body.workOrders).toBeNull();
    expect(body.machinesDown).toEqual({ count: 0 });

    const { user: outsider } = await createWorkspaceMember({ role: "owner" });
    expect(
      (await asUser(outsider)(`/home/plant?workspaceId=${s.workspaceId}`))
        .status,
    ).toBe(403);
  });
});
