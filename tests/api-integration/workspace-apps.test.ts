import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  registerItemTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { json } from "./helpers/cycles";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// The platform frame of the manufacturing apps: Settings → Apps (switch on
// and off, data kept, refusals), the app gate, sites and units of measure.

type User = typeof schema.userTable.$inferSelect;

async function scene() {
  const { user: admin, workspace } = await createWorkspaceMember({
    role: "admin",
    userName: "Ada",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const { user: outsider, workspace: other } = await createWorkspaceMember({
    role: "admin",
    userName: "Oz",
  });
  const { app } = createApp();
  const as =
    (user: User) =>
    (path: string, init?: RequestInit): Promise<Response> => {
      mockAuthenticatedSession(user);
      return app.request(`/api${path}`, init);
    };
  return {
    workspace,
    other,
    admin: as(admin),
    member: as(member),
    viewer: as(viewer),
    outsider: as(outsider),
  };
}

beforeEach(async () => {
  await resetTestDatabase();
});

describe("Settings → Apps", () => {
  it("starts with every app off, and any member can read the list", async () => {
    const { workspace, viewer } = await scene();
    const response = await viewer(`/workspace/${workspace.id}/apps`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      apps: { key: string; enabled: boolean }[];
      enabled: string[];
    };
    expect(body.enabled).toEqual([]);
    expect(body.apps.map((app) => app.key)).toEqual(
      expect.arrayContaining(["quality", "maintenance", "costing"]),
    );
    expect(body.apps.every((app) => !app.enabled)).toBe(true);
  });

  it("refuses non-members and members without workspace:manage_settings", async () => {
    const { workspace, member, outsider } = await scene();
    expect((await outsider(`/workspace/${workspace.id}/apps`)).status).toBe(
      403,
    );
    const put = json("PUT", { enabled: true });
    expect(
      (await member(`/workspace/${workspace.id}/apps/quality`, put)).status,
    ).toBe(403);
    expect(
      (await outsider(`/workspace/${workspace.id}/apps/quality`, put)).status,
    ).toBe(403);
  });

  it("switches on and off, keeps the row, and restores it", async () => {
    const { workspace, admin } = await scene();
    const on = await admin(
      `/workspace/${workspace.id}/apps/quality`,
      json("PUT", { enabled: true }),
    );
    expect(on.status).toBe(200);
    expect(((await on.json()) as { enabled: string[] }).enabled).toEqual([
      "quality",
    ]);

    const off = await admin(
      `/workspace/${workspace.id}/apps/quality`,
      json("PUT", { enabled: false }),
    );
    expect(((await off.json()) as { enabled: string[] }).enabled).toEqual([]);

    const [row] = await db
      .select()
      .from(workspaceAppTable)
      .where(
        and(
          eq(workspaceAppTable.workspaceId, workspace.id),
          eq(workspaceAppTable.appKey, "quality"),
        ),
      );
    expect(row).toMatchObject({ enabled: false });
    expect(row?.enabledAt).not.toBeNull();
    expect(row?.disabledAt).not.toBeNull();

    const again = await admin(
      `/workspace/${workspace.id}/apps/quality`,
      json("PUT", { enabled: true }),
    );
    expect(((await again.json()) as { enabled: string[] }).enabled).toEqual([
      "quality",
    ]);
  });

  it("refuses apps this version doesn't ship and unknown keys", async () => {
    const { workspace, admin } = await scene();
    const put = json("PUT", { enabled: true });
    expect(
      (await admin(`/workspace/${workspace.id}/apps/inventory`, put)).status,
    ).toBe(400);
    expect(
      (await admin(`/workspace/${workspace.id}/apps/warehouse`, put)).status,
    ).toBe(400);
  });

  it("refuses to switch off an app another enabled app requires", async () => {
    const { workspace, admin } = await scene();
    // Inventory requires Items; Inventory does not ship yet, so set the rows directly.
    await db.insert(workspaceAppTable).values([
      {
        workspaceId: workspace.id,
        appKey: "items",
        enabled: true,
        enabledAt: new Date(),
      },
      {
        workspaceId: workspace.id,
        appKey: "inventory",
        enabled: true,
        enabledAt: new Date(),
      },
    ]);
    const response = await admin(
      `/workspace/${workspace.id}/apps/items`,
      json("PUT", { enabled: false }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "APP_REQUIRED_BY",
      apps: ["inventory"],
    });
  });

  it("keeps switches per workspace", async () => {
    const { workspace, other, admin } = await scene();
    await admin(
      `/workspace/${workspace.id}/apps/quality`,
      json("PUT", { enabled: true }),
    );
    const rows = await db
      .select()
      .from(workspaceAppTable)
      .where(eq(workspaceAppTable.workspaceId, other.id));
    expect(rows).toEqual([]);
  });

  it("reads app settings as defaults when none were set; apps without settings refuse writes", async () => {
    const { workspace, admin, viewer } = await scene();
    const read = await viewer(
      `/workspace/${workspace.id}/apps/quality/settings`,
    );
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ key: "quality", enabled: false });
    const write = await viewer(
      `/workspace/${workspace.id}/apps/quality/settings`,
      json("PATCH", { settings: {} }),
    );
    expect(write.status).toBe(403);
    // An admin passes the permission; the app decides whether it has settings.
    const adminWrite = await admin(
      `/workspace/${workspace.id}/apps/people/settings`,
      json("PATCH", { settings: { anything: true } }),
    );
    expect(adminWrite.status).toBe(400);
  });
});

describe("sites", () => {
  it("lets admins add, change, archive, restore and delete; members read", async () => {
    const { workspace, admin, member } = await scene();
    const created = await admin(
      `/workspace/${workspace.id}/sites`,
      json("POST", {
        code: "PLT1",
        name: "Plant one",
        timezone: "Europe/Berlin",
      }),
    );
    expect(created.status).toBe(200);
    const site = (await created.json()) as { id: string; code: string };

    expect(
      (
        await member(
          `/workspace/${workspace.id}/sites`,
          json("POST", { code: "X", name: "X" }),
        )
      ).status,
    ).toBe(403);
    const list = (await (
      await member(`/workspace/${workspace.id}/sites`)
    ).json()) as {
      id: string;
    }[];
    expect(list.map((item) => item.id)).toEqual([site.id]);

    const taken = await admin(
      `/workspace/${workspace.id}/sites`,
      json("POST", { code: "plt1", name: "Again" }),
    );
    expect(taken.status).toBe(409);

    const badZone = await admin(
      `/workspace/${workspace.id}/sites`,
      json("POST", { code: "P2", name: "Two", timezone: "Mars/Olympus" }),
    );
    expect(badZone.status).toBe(400);

    const archived = await admin(
      `/site/${site.id}`,
      json("PATCH", { archived: true }),
    );
    expect(archived.status).toBe(200);
    const visible = (await (
      await member(`/workspace/${workspace.id}/sites`)
    ).json()) as unknown[];
    expect(visible).toHaveLength(0);
    const all = (await (
      await member(`/workspace/${workspace.id}/sites?includeArchived=true`)
    ).json()) as unknown[];
    expect(all).toHaveLength(1);

    const restored = await admin(
      `/site/${site.id}`,
      json("PATCH", { archived: false }),
    );
    expect(
      ((await restored.json()) as { archivedAt: string | null }).archivedAt,
    ).toBeNull();

    expect((await member(`/site/${site.id}`, json("DELETE", {}))).status).toBe(
      403,
    );
    expect((await admin(`/site/${site.id}`, { method: "DELETE" })).status).toBe(
      200,
    );
  });

  it("hides another workspace's site (404) and only links top-level locations", async () => {
    const { workspace, admin, outsider } = await scene();
    const site = (await (
      await admin(
        `/workspace/${workspace.id}/sites`,
        json("POST", { code: "A", name: "A" }),
      )
    ).json()) as { id: string };
    expect(
      (await outsider(`/site/${site.id}`, json("PATCH", { name: "Mine" })))
        .status,
    ).toBe(404);

    const [hall] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: workspace.id,
        kind: "location",
        name: "Hall",
        code: "HALL",
      })
      .returning();
    const [bay] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: workspace.id,
        kind: "location",
        name: "Bay",
        code: "BAY",
        parentId: hall?.id,
      })
      .returning();
    expect(
      (
        await admin(
          `/site/${site.id}`,
          json("PATCH", { registerItemId: bay?.id }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await admin(
          `/site/${site.id}`,
          json("PATCH", { registerItemId: hall?.id }),
        )
      ).status,
    ).toBe(200);
    const second = await admin(
      `/workspace/${workspace.id}/sites`,
      json("POST", { code: "B", name: "B", registerItemId: hall?.id }),
    );
    expect(second.status).toBe(409);
  });
});

describe("units of measure", () => {
  type UnitList = {
    units: {
      id: string;
      code: string;
      active: boolean;
      standardCode: string | null;
      protected: boolean;
    }[];
    conversions: {
      id: string;
      fromUnitId: string;
      toUnitId: string;
      factor: string;
    }[];
  };

  it("seeds the standard list once, on first read by any member", async () => {
    const { workspace, viewer, member } = await scene();
    const first = (await (
      await viewer(`/workspace/${workspace.id}/units`)
    ).json()) as UnitList;
    const second = (await (
      await member(`/workspace/${workspace.id}/units`)
    ).json()) as UnitList;
    expect(second.units).toHaveLength(first.units.length);
    const each = first.units.find((unit) => unit.code === "EA");
    expect(each).toMatchObject({ active: true, protected: true });
    expect(first.units.find((unit) => unit.code === "kg")?.active).toBe(true);
    expect(first.units.find((unit) => unit.code === "lb")?.active).toBe(false);
    expect(first.conversions.length).toBeGreaterThan(0);
  });

  it("switches to imperial without touching counts or Each", async () => {
    const { workspace, admin, member } = await scene();
    expect(
      (
        await member(
          `/workspace/${workspace.id}/units/system`,
          json("POST", { system: "imperial" }),
        )
      ).status,
    ).toBe(403);
    const response = await admin(
      `/workspace/${workspace.id}/units/system`,
      json("POST", { system: "imperial" }),
    );
    const body = (await response.json()) as UnitList;
    expect(body.units.find((unit) => unit.code === "lb")?.active).toBe(true);
    expect(body.units.find((unit) => unit.code === "kg")?.active).toBe(false);
    expect(body.units.find((unit) => unit.code === "EA")?.active).toBe(true);
  });

  it("protects Each, refuses codes that differ only by case, and converts within a dimension", async () => {
    const { workspace, admin } = await scene();
    const list = (await (
      await admin(`/workspace/${workspace.id}/units`)
    ).json()) as UnitList;
    const each = list.units.find((unit) => unit.code === "EA");
    const kg = list.units.find((unit) => unit.code === "kg");
    expect(
      (await admin(`/unit/${each?.id}`, json("PATCH", { active: false })))
        .status,
    ).toBe(409);
    expect(
      (await admin(`/unit/${each?.id}`, { method: "DELETE" })).status,
    ).toBe(409);

    expect(
      (
        await admin(
          `/workspace/${workspace.id}/units`,
          json("POST", { code: "KG", name: "x", dimension: "mass" }),
        )
      ).status,
    ).toBe(409);

    const box = (await (
      await admin(
        `/workspace/${workspace.id}/units`,
        json("POST", { code: "CTN", name: "Carton", dimension: "count" }),
      )
    ).json()) as { id: string };
    const wrong = await admin(
      `/workspace/${workspace.id}/unit-conversions`,
      json("POST", { fromUnitId: box.id, toUnitId: kg?.id, factor: "12" }),
    );
    expect(wrong.status).toBe(400);
    const right = await admin(
      `/workspace/${workspace.id}/unit-conversions`,
      json("POST", { fromUnitId: box.id, toUnitId: each?.id, factor: "12" }),
    );
    expect(right.status).toBe(200);
    const conversion = (await right.json()) as { id: string; factor: string };
    expect(conversion.factor).toBe("12");
    const reverse = await admin(
      `/workspace/${workspace.id}/unit-conversions`,
      json("POST", { fromUnitId: each?.id, toUnitId: box.id, factor: "0.5" }),
    );
    expect(reverse.status).toBe(409);
    expect(
      (await admin(`/unit-conversion/${conversion.id}`, { method: "DELETE" }))
        .status,
    ).toBe(200);
    expect((await admin(`/unit/${box.id}`, { method: "DELETE" })).status).toBe(
      200,
    );
  });

  it("hides another workspace's units", async () => {
    const { workspace, admin, outsider } = await scene();
    const list = (await (
      await admin(`/workspace/${workspace.id}/units`)
    ).json()) as UnitList;
    const kg = list.units.find((unit) => unit.code === "kg");
    expect(
      (await outsider(`/unit/${kg?.id}`, json("PATCH", { name: "Mine" })))
        .status,
    ).toBe(404);
  });
});
