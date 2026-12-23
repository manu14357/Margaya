import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  guardRuleTable,
  inventoryLocationTable,
  itemTable,
  registerItemTable,
  siteTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// The workspace's list of storage types: rules and locations add the names
// they use, a rename reaches them all, a used type can't be deleted, and
// only admins change the list.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const member = await addWorkspaceMember(workspaceId, "member");
  await db.insert(workspaceAppTable).values({
    workspaceId,
    appKey: "inventory",
    enabled: true,
    enabledBy: owner.id,
  });
  const [unit] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const [item] = await db
    .insert(itemTable)
    .values({
      workspaceId,
      number: "P-1",
      kind: "part",
      name: "Paint",
      unitId: unit?.id ?? "",
    })
    .returning();
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const [register] = await db
    .insert(registerItemTable)
    .values({ workspaceId, kind: "location", name: "Fridge", code: "FRIDGE" })
    .returning();
  const binId = register?.id ?? "";
  await db.insert(inventoryLocationTable).values({
    registerItemId: binId,
    workspaceId,
    siteId: site?.id ?? "",
    storageTypes: ["cold"],
  });
  const { app } = createApp();
  const call = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    const response = await app.request(`/api/inventory/${workspaceId}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json: Json = {};
    try {
      json = JSON.parse(text) as Json;
    } catch {
      json = { message: text };
    }
    return { status: response.status, json, text };
  };
  const ok = async (as: User, method: string, path: string, body?: unknown) => {
    const answer = await call(as, method, path, body);
    expect(answer.status, answer.text).toBeLessThan(300);
    return answer.json;
  };
  return { owner, member, itemId: item?.id ?? "", binId, call, ok };
}

const names = (list: Json) =>
  (list.storageTypes as Json[]).map((type) => type.name);

describe("storage types", () => {
  it("adds, renames everywhere and refuses to delete a used type", async () => {
    const s = await scene();
    let list = await s.ok(s.owner, "POST", "/storage-types", {
      name: " Cold ",
    });
    expect(names(list)).toEqual(["cold"]);
    expect(
      (await s.call(s.owner, "POST", "/storage-types", { name: "COLD" }))
        .status,
    ).toBe(409);

    // A rule naming a type that isn't listed adds it, in lower case.
    const rules = await s.ok(s.owner, "POST", "/storage-rules", {
      name: "Keep cold",
      itemId: s.itemId,
      storageTypes: ["Cold", "Flammable  Store"],
      severity: "warn",
    });
    expect(rules.rules[0].storageTypes).toEqual(["cold", "flammable store"]);
    expect(rules.storageTypes).toEqual(["cold", "flammable store"]);

    list = await s.ok(s.member, "GET", "/storage-types");
    const cold = list.storageTypes.find((type: Json) => type.name === "cold");
    expect(cold).toMatchObject({ locations: 1, rules: 1 });

    expect(
      (await s.call(s.owner, "DELETE", `/storage-types/${cold.id}`)).status,
    ).toBe(409);

    list = await s.ok(s.owner, "PATCH", `/storage-types/${cold.id}`, {
      name: "Chilled",
    });
    expect(names(list)).toEqual(["chilled", "flammable store"]);
    const [bin] = await db
      .select({ storageTypes: inventoryLocationTable.storageTypes })
      .from(inventoryLocationTable)
      .where(eq(inventoryLocationTable.registerItemId, s.binId));
    expect(bin?.storageTypes).toEqual(["chilled"]);
    const [rule] = await db
      .select({ storageTypes: guardRuleTable.storageTypes })
      .from(guardRuleTable);
    expect([...(rule?.storageTypes ?? [])].sort()).toEqual([
      "chilled",
      "flammable store",
    ]);

    const spare = await s.ok(s.owner, "POST", "/storage-types", {
      name: "dry",
    });
    const dry = spare.storageTypes.find((type: Json) => type.name === "dry");
    list = await s.ok(s.owner, "DELETE", `/storage-types/${dry.id}`);
    expect(names(list)).toEqual(["chilled", "flammable store"]);
  });

  it("lets members read the list but not change it", async () => {
    const s = await scene();
    const list = await s.ok(s.owner, "POST", "/storage-types", {
      name: "cold",
    });
    const id = list.storageTypes[0].id;
    expect((await s.call(s.member, "GET", "/storage-types")).status).toBe(200);
    expect(
      (await s.call(s.member, "POST", "/storage-types", { name: "dry" }))
        .status,
    ).toBe(403);
    expect(
      (await s.call(s.member, "PATCH", `/storage-types/${id}`, { name: "x" }))
        .status,
    ).toBe(403);
    expect(
      (await s.call(s.member, "DELETE", `/storage-types/${id}`)).status,
    ).toBe(403);
    expect(
      (await s.call(s.owner, "PATCH", "/storage-types/nope", { name: "x" }))
        .status,
    ).toBe(404);
  });
});
