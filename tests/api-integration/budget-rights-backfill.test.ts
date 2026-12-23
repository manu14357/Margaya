import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { workspaceAppTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  backfillDerivedRights,
  backfillRoleActions,
} from "../../apps/api/src/migrations/role-action-backfill";
import { backfillRolePermissions } from "../../apps/api/src/utils/backfill-role-permissions";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Budgets got rights of their own. Who could see or set them before still
// can after the upgrade, whatever role they have.

type Payload = Record<string, string[]>;

const LEGACY: Record<string, Payload> = {
  // A default row an admin gave the costs, and one nobody changed.
  member: { project: ["create", "read"], cost: ["read"] },
  viewer: { project: ["read"] },
  controller: { project: ["read"], cost: ["read", "update"] },
  lead: { project: ["read", "update"], cost: ["read"] },
  editor: { project: ["read", "update"], task: ["read"] },
};

async function seed(workspaceId: string) {
  await db.insert(schema.workspaceRoleTable).values([
    ...Object.entries(LEGACY).map(([role, permission]) => ({
      workspaceId,
      role,
      permission: JSON.stringify(permission),
    })),
    { workspaceId, role: "broken", permission: "not json" },
  ]);
}

async function budgetRights(workspaceId: string) {
  const rows = await db
    .select()
    .from(schema.workspaceRoleTable)
    .where(eq(schema.workspaceRoleTable.workspaceId, workspaceId));
  return Object.fromEntries(
    rows
      .filter((row) => row.role !== "broken")
      .map((row) => [row.role, JSON.parse(row.permission).budget ?? null]),
  );
}

/** What the API runs when it starts. */
async function boot() {
  await backfillRolePermissions();
  await backfillRoleActions();
}

describe("API integration: budget rights of existing roles", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("gives budgets to every role that had them, once", async () => {
    const { workspace } = await createWorkspaceMember({ role: "owner" });
    await seed(workspace.id);
    await boot();
    expect(await budgetRights(workspace.id)).toEqual({
      member: ["read"],
      viewer: null,
      controller: ["read"],
      lead: ["read", "update"],
      editor: null,
    });
    const rows = await db
      .select()
      .from(schema.workspaceRoleTable)
      .where(eq(schema.workspaceRoleTable.role, "lead"));
    expect(JSON.parse(rows[0]?.permission ?? "{}")).toMatchObject(
      LEGACY.lead as Payload,
    );

    // An admin takes the right away; the next start leaves it so.
    await db
      .update(schema.workspaceRoleTable)
      .set({ permission: JSON.stringify(LEGACY.lead) })
      .where(eq(schema.workspaceRoleTable.role, "lead"));
    await boot();
    expect((await budgetRights(workspace.id)).lead).toBeNull();
    expect(await backfillDerivedRights()).toEqual({ pending: [], updated: 0 });

    // Nor does a role made later get it by itself.
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId: workspace.id,
      role: "later",
      permission: JSON.stringify(LEGACY.lead),
    });
    await boot();
    expect((await budgetRights(workspace.id)).later).toBeNull();
  });

  it("lets a custom role set a budget as before", async () => {
    const { workspace, user } = await createWorkspaceMember({ role: "lead" });
    const { project } = await createProjectFixture({
      workspaceId: workspace.id,
    });
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "costing",
      enabled: true,
      enabledBy: user.id,
    });
    await seed(workspace.id);
    mockAuthenticatedSession(user);
    const { app } = createApp();
    const set = () =>
      app.request(`/api/costing/project/${project.id}/budget`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          budgets: [{ kind: "total", amountMinor: 10_000 }],
        }),
      });
    expect((await set()).status).toBe(403);
    await boot();
    const saved = await set();
    expect(saved.status, await saved.clone().text()).toBe(200);
  });
});
