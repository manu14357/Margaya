import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  apikeyTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { appKeySchema } from "../../apps/api/src/workspace-app/schema";
import {
  defaultRolePayloads,
  grantsWithin,
  type PermissionStatements,
  roleTemplates,
} from "../../packages/permissions/src";
import { type AuthUser, authClient, ORIGIN } from "./helpers/audit-log";
import { resetTestDatabase } from "./helpers/database";

// Role templates (wave 7): "New role from template" saves a normal custom
// role, through the same endpoint as any other. Each template, the built-in
// viewer and member, and API keys are checked against real routes: a route
// answers anything but 403 exactly when the role grants what it needs.

beforeEach(() => resetTestDatabase());

type Check = {
  method: "GET" | "POST" | "PUT";
  path: string;
  needs: PermissionStatements;
};

// Writes send an empty body: the guard runs before the validator, so an
// allowed caller gets 400 and nothing is written.
const CHECKS: Check[] = [
  {
    method: "GET",
    path: "/production/:ws/orders",
    needs: { work_order: ["read"] },
  },
  {
    method: "POST",
    path: "/production/:ws/orders",
    needs: { work_order: ["create"] },
  },
  {
    method: "GET",
    path: "/scheduling/:ws/plan",
    needs: { schedule: ["read"], work_order: ["read"] },
  },
  { method: "GET", path: "/items/workspace/:ws", needs: { item: ["read"] } },
  { method: "POST", path: "/items/workspace/:ws", needs: { item: ["create"] } },
  { method: "GET", path: "/inventory/:ws/stock", needs: { stock: ["read"] } },
  {
    method: "POST",
    path: "/inventory/:ws/counts",
    needs: { stock: ["read", "count"] },
  },
  {
    method: "POST",
    path: "/inventory/:ws/adjustments",
    needs: { stock: ["read", "adjust"] },
  },
  { method: "GET", path: "/lots/:ws/lots", needs: { lot: ["read"] } },
  {
    method: "POST",
    path: "/lots/:ws/recalls",
    needs: { lot: ["read", "recall"] },
  },
  {
    method: "POST",
    path: "/purchasing/:ws/suppliers",
    needs: { supplier: ["create"] },
  },
  {
    method: "POST",
    path: "/purchasing/:ws/orders",
    needs: { purchase_order: ["create"] },
  },
  { method: "POST", path: "/purchasing/:ws/rfqs", needs: { rfq: ["create"] } },
  {
    method: "GET",
    path: "/sales/:ws/quotes",
    needs: { sales_quote: ["read"] },
  },
  {
    method: "POST",
    path: "/customers/:ws/customers",
    needs: { customer: ["create"] },
  },
  {
    method: "POST",
    path: "/customers/:ws/price-lists",
    needs: { sales_price: ["read", "update"] },
  },
  {
    method: "POST",
    path: "/sales/:ws/invoices",
    needs: { sales_invoice: ["create"] },
  },
  {
    method: "GET",
    path: "/service/:ws/jobs",
    needs: { service_job: ["read"] },
  },
  {
    method: "GET",
    path: "/quality/workspace/:ws/issues",
    needs: { quality_issue: ["read"] },
  },
  {
    method: "GET",
    path: "/maintenance/workspace/:ws/orders",
    needs: { maintenance: ["read"] },
  },
  {
    method: "GET",
    path: "/machine-signals/:ws/machines",
    needs: { machine_signal: ["read"] },
  },
  {
    method: "POST",
    path: "/machine-signals/:ws/sources",
    needs: { machine_signal: ["manage"] },
  },
  { method: "GET", path: "/people/:ws/people", needs: { people: ["read"] } },
  {
    method: "PUT",
    path: "/workspace/:ws/apps/quality",
    needs: { workspace: ["manage_settings"] },
  },
];

async function scene() {
  const client = authClient();
  const owner = await client.signup("Owner");
  const workspace = await client.ok<{ id: string }>(
    "/organization/create",
    { name: "P Plant", slug: `p-plant-${owner.id.slice(0, 8).toLowerCase()}` },
    owner.cookie,
  );
  const workspaceId = workspace.id;
  await db
    .insert(workspaceAppTable)
    .values(
      appKeySchema.options.map((appKey) => ({
        workspaceId,
        appKey,
        enabled: true,
      })),
    )
    .onConflictDoNothing();

  const join = async (name: string, role: string) => {
    const user = await client.signup(name);
    await db.insert(workspaceUserTable).values({
      workspaceId,
      userId: user.id,
      role,
      joinedAt: new Date(),
    });
    return user;
  };

  const call = (check: Check, headers: Record<string, string>) =>
    client.app.request(`/api${check.path.replace(":ws", workspaceId)}`, {
      method: check.method,
      headers: {
        Origin: ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body: check.method === "GET" ? undefined : "{}",
    });
  const as = (user: AuthUser) => (check: Check) =>
    call(check, { Cookie: user.cookie });

  /** Every check's verdict for a caller, against what it should be. */
  const verdicts = async (
    caller: (check: Check) => Promise<Response>,
    granted: PermissionStatements,
  ) => {
    const out: string[] = [];
    for (const check of CHECKS) {
      const status = (await caller(check)).status;
      expect(status, `${check.method} ${check.path}`).not.toBe(401);
      const allowed = status !== 403;
      const expected = grantsWithin(check.needs, granted);
      if (allowed !== expected)
        out.push(
          `${check.method} ${check.path}: ${allowed ? "allowed" : "refused"} (${status})`,
        );
    }
    return out;
  };

  return { client, owner, workspaceId, join, call, as, verdicts };
}

describe("API integration: role templates", () => {
  it("saves every template as a normal custom role, with its exact rights", async () => {
    const s = await scene();
    for (const template of roleTemplates) {
      await s.client.ok(
        "/organization/create-role",
        {
          organizationId: s.workspaceId,
          role: template.roleName,
          permission: template.permissions,
        },
        s.owner.cookie,
      );
    }
    const rows = await db
      .select()
      .from(workspaceRoleTable)
      .where(eq(workspaceRoleTable.workspaceId, s.workspaceId));
    const names = rows.map((row) => row.role).sort();
    expect(names).toEqual(
      [
        "admin",
        "member",
        "viewer",
        ...roleTemplates.map((template) => template.roleName),
      ].sort(),
    );
    for (const template of roleTemplates) {
      const row = rows.find((one) => one.role === template.roleName);
      const stored = JSON.parse(row?.permission ?? "{}");
      for (const [resource, actions] of Object.entries(template.permissions))
        if (actions.length > 0)
          expect([...stored[resource]].sort(), template.key).toEqual(
            [...actions].sort(),
          );
    }
  });

  it("lets each template do what it grants and nothing else", async () => {
    const s = await scene();
    const wrong: string[] = [];
    for (const template of roleTemplates) {
      await s.client.ok(
        "/organization/create-role",
        {
          organizationId: s.workspaceId,
          role: template.roleName,
          permission: template.permissions,
        },
        s.owner.cookie,
      );
      const person = await s.join(template.key, template.roleName);
      for (const line of await s.verdicts(s.as(person), template.permissions))
        wrong.push(`${template.key}: ${line}`);
    }
    expect(wrong).toEqual([]);
  });

  it("holds viewers and members to their built-in rights", async () => {
    const s = await scene();
    const viewer = await s.join("Vera", "viewer");
    const member = await s.join("Mo", "member");
    expect(await s.verdicts(s.as(viewer), defaultRolePayloads.viewer)).toEqual(
      [],
    );
    expect(await s.verdicts(s.as(member), defaultRolePayloads.member)).toEqual(
      [],
    );
    // The plant's money and settings stay closed to both.
    const priceList = CHECKS.find((check) =>
      check.path.endsWith("price-lists"),
    );
    if (!priceList) throw new Error("no price list check");
    expect((await s.as(member)(priceList)).status).toBe(403);
    expect((await s.as(viewer)(priceList)).status).toBe(403);
  });

  it("stops an API key at the areas it was given", async () => {
    const s = await scene();
    const keyFor = async (permissions: Record<string, string[]>) => {
      const key = `margaya_test_${randomUUID()}`;
      await db.insert(apikeyTable).values({
        referenceId: s.owner.id,
        userId: s.owner.id,
        key: createHash("sha256").update(key).digest("base64url"),
        name: "p-scope",
        createdAt: new Date(),
        updatedAt: new Date(),
        permissions: JSON.stringify({
          "margaya:access": ["custom"],
          ...permissions,
        }),
        enabled: true,
      });
      return (check: Check) =>
        s.call(check, { Authorization: `Bearer ${key}` });
    };
    const machines = await keyFor({ machine_signal: ["read"] });
    const items = await keyFor({
      item: ["create", "read", "update", "delete"],
    });
    const byPath = (method: string, path: string) => {
      const found = CHECKS.find(
        (check) => check.method === method && check.path === path,
      );
      if (!found) throw new Error(path);
      return found;
    };
    const listMachines = byPath("GET", "/machine-signals/:ws/machines");
    const addSource = byPath("POST", "/machine-signals/:ws/sources");
    const listItems = byPath("GET", "/items/workspace/:ws");
    const addItem = byPath("POST", "/items/workspace/:ws");
    const stock = byPath("GET", "/inventory/:ws/stock");

    expect((await machines(listMachines)).status).toBe(200);
    const refused = await machines(addSource);
    expect(refused.status).toBe(403);
    expect(await refused.text()).toBe("Insufficient API key scope");
    expect((await machines(listItems)).status).toBe(403);

    expect((await items(listItems)).status).toBe(200);
    expect((await items(addItem)).status).toBe(400);
    const noStock = await items(stock);
    expect(noStock.status).toBe(403);
    expect(await noStock.text()).toBe("Insufficient API key scope");
    expect((await items(listMachines)).status).toBe(403);
  });
});
