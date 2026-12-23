import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { resolveTrialEndsAt } from "../../apps/api/src/billing/controllers/get-workspace-billing";
import db from "../../apps/api/src/database";
import {
  supplierTable,
  workspaceBillingTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { taskCreator } from "../../apps/api/src/inventory-stock/refill-tasks";
import { whoCan } from "../../apps/api/src/role-report/who-can";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { type Json, purchasingScene, type User } from "./helpers/purchasing";

// A member can hold several roles ("member,qc"): the module routes give them
// what any of those roles grants, and nothing that none of them does.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await purchasingScene({
    apps: ["items", "quality", "inventory", "purchasing"],
  });
  const { workspaceId } = s;
  const role = (name: string, permission: Json) =>
    db.insert(workspaceRoleTable).values({
      workspaceId,
      role: name,
      permission: JSON.stringify(permission),
    });
  await role("inspector", {
    quality_issue: ["read", "create"],
    gauge: ["read"],
  });
  await role("storekeeper", { item: ["read"], stock: ["read", "move"] });
  await role("buyer", { supplier: ["read"], purchase_order: ["read"] });
  await role("qc", { quality_issue: ["close"], gauge: ["update"] });
  const supplierId = await s.supplier("Acme");
  const itemId = await s.item("BOLT");
  const status = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => (await s.request(as, method, path, body)).status;
  return { ...s, supplierId, itemId, status };
}

describe("a member with several roles in the modules", () => {
  it("opens what any of the roles grants, and gets 403 for what none does", async () => {
    const s = await scene();
    const { workspaceId: w } = s;
    const reads = {
      quality: [
        `/quality/workspace/${w}/issues`,
        `/quality/workspace/${w}/gauges`,
      ],
      items: [
        `/items/workspace/${w}`,
        `/items/item/${s.itemId}`,
        `/items/workspace/${w}/categories`,
      ],
      inventory: [
        `/inventory/${w}/stock`,
        `/inventory/${w}/documents`,
        `/inventory/${w}/counts`,
        `/inventory/${w}/stock/items/${s.itemId}`,
      ],
      purchasing: [`${s.p}/suppliers`, `${s.p}/orders`],
    };
    const open = async (as: User, paths: string[]) => {
      const answers = new Set<number>();
      for (const path of paths) answers.add(await s.status(as, "GET", path));
      return [...answers];
    };

    // Each role by itself opens its own module only.
    const one = async (role: string, module: keyof typeof reads) => {
      const person = await addWorkspaceMember(w, role);
      for (const [key, paths] of Object.entries(reads)) {
        if (role === "storekeeper" && key === "items") continue;
        expect([role, key, await open(person, paths)]).toEqual([
          role,
          key,
          [key === module ? 200 : 403],
        ]);
      }
    };
    await one("inspector", "quality");
    await one("storekeeper", "inventory");
    await one("buyer", "purchasing");

    // Together they open all four, in whatever order the roles are written.
    for (const role of [
      "inspector,storekeeper,buyer",
      "buyer, storekeeper ,inspector",
    ]) {
      const person = await addWorkspaceMember(w, role);
      for (const [key, paths] of Object.entries(reads)) {
        expect([role, key, await open(person, paths)]).toEqual([
          role,
          key,
          [200],
        ]);
      }
      const none: [string, string, Json?][] = [
        ["PATCH", `/quality/workspace/${w}/settings`, {}],
        ["POST", `/items/workspace/${w}`, { number: "X", name: "X" }],
        ["PATCH", `/items/item/${s.itemId}`, { name: "Y" }],
        ["POST", `/inventory/${w}/counts`, {}],
        ["PATCH", `/inventory/${w}/settings`, {}],
        ["POST", `${s.p}/suppliers`, { name: "New" }],
        ["DELETE", `${s.p}/suppliers/${s.supplierId}`],
        ["POST", `${s.p}/orders`, { supplierId: s.supplierId, lines: [] }],
        ["GET", `${s.p}/rfqs`],
      ];
      for (const [method, path, body] of none) {
        expect([
          method,
          path,
          await s.status(person, method, path, body),
        ]).toEqual([method, path, 403]);
      }
    }
  });

  it("adds a custom role to a built-in one, and leaves the rest shut", async () => {
    const s = await scene();
    const { workspaceId: w } = s;
    const both = await addWorkspaceMember(w, "member,qc");
    const { project } = await createProjectFixture({ workspaceId: w });
    const issue = await s.ok(both, "POST", `/quality/workspace/${w}/issues`, {
      projectId: project.id,
      title: "Scratched",
    });
    const close = (as: User) =>
      s.request(as, "POST", `/quality/issue/${issue.id}/close`, {});
    // Only "qc" may close an NCR; only "member" may change items and suppliers.
    expect((await close(s.member)).status).toBe(403);
    expect((await close(both)).status).not.toBe(403);
    await s.ok(both, "PATCH", `/items/item/${s.itemId}`, { name: "Bolt M6" });
    await s.ok(both, "POST", `${s.p}/suppliers`, { name: "Beta" });
    expect(await s.status(both, "GET", `/inventory/${w}/stock`)).toBe(200);
    // "member" doesn't delete and "qc" doesn't either.
    expect(await s.status(both, "DELETE", `/items/item/${s.itemId}`)).toBe(403);
    expect(
      await s.status(both, "DELETE", `${s.p}/suppliers/${s.supplierId}`),
    ).toBe(403);
    expect(
      await db.$count(supplierTable, eq(supplierTable.workspaceId, w)),
    ).toBe(2);
  });
});

describe("an owner or admin who also holds another role", () => {
  it("creates the refill tasks nobody asked for, owners first", async () => {
    const { user, workspace } = await createWorkspaceMember({
      role: "member",
    });
    const { project } = await createProjectFixture({
      workspaceId: workspace.id,
    });
    const creator = async () =>
      (await taskCreator(workspace.id, project.id, [null]))?.id ?? null;
    expect(await creator()).toBeNull();
    const admin = await addWorkspaceMember(workspace.id, "member,admin");
    expect(await creator()).toBe(admin.id);
    const owner = await addWorkspaceMember(workspace.id, "qc, owner");
    expect(await creator()).toBe(owner.id);
    // A role whose name only contains the word doesn't count.
    await db
      .update(workspaceUserTable)
      .set({ role: "product-owner" })
      .where(eq(workspaceUserTable.userId, owner.id));
    expect(await creator()).toBe(admin.id);
    expect(user.id).not.toBe(admin.id);
  });

  it("is found by the trial of their earlier workspace", async () => {
    const first = await createWorkspaceMember({ role: "owner,qc" });
    const trialEndsAt = new Date("2026-12-20T00:00:00Z");
    await db
      .insert(workspaceBillingTable)
      .values({ workspaceId: first.workspace.id, trialEndsAt });
    const second = await createWorkspaceMember();
    await db.insert(workspaceUserTable).values({
      workspaceId: second.workspace.id,
      userId: first.user.id,
      role: "admin,owner",
      joinedAt: new Date(),
    });
    expect(await resolveTrialEndsAt(second.workspace.id)).toEqual(trialEndsAt);
  });

  it("is named under each of their roles in who can do what", async () => {
    const { user, workspace } = await createWorkspaceMember({ role: "owner" });
    await db.insert(workspaceRoleTable).values({
      workspaceId: workspace.id,
      role: "qc",
      permission: JSON.stringify({ quality_issue: ["close"] }),
    });
    const both = await addWorkspaceMember(workspace.id, "member,qc");
    const report = await whoCan({
      workspaceId: workspace.id,
      permission: "quality_issue:close",
      seesEmails: false,
      userId: user.id,
    });
    expect(report.members.map((member) => member.id).sort()).toEqual(
      [both.id, user.id].sort(),
    );
    expect(
      report.roles.filter((role) => ["member", "qc"].includes(role.role)),
    ).toEqual([
      { role: "member", grants: false, memberCount: 1 },
      { role: "qc", grants: true, memberCount: 1 },
    ]);
  });
});
