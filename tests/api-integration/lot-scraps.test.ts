import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  inventoryBalanceTable,
  inventoryReasonTable,
  itemTable,
  lotTable,
  siteTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// Undoing a lot's scrap from the lot: the adjustment line is corrected so
// the lot's part is zero and the pieces are back. Needs stock:adjust.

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
  for (const appKey of ["items", "inventory", "lots"]) {
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
  }
  const [unit] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const [item] = await db
    .insert(itemTable)
    .values({
      workspaceId,
      number: "B-1",
      kind: "part",
      name: "Resin",
      unitId: unit?.id ?? "",
      tracking: "batch",
    })
    .returning();
  const itemId = item?.id ?? "";
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const [reason] = await db
    .insert(inventoryReasonTable)
    .values({ workspaceId, kind: "scrap", name: "Damaged" })
    .returning();
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    const response = await app.request(`/api${path}`, {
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
    const answer = await request(as, method, path, body);
    expect(answer.status, answer.text).toBeLessThan(300);
    return answer.json;
  };
  const inv = `/inventory/${workspaceId}`;
  const receipt = await ok(owner, "POST", `${inv}/documents`, {
    kind: "receipt",
    siteId,
    lines: [
      {
        itemId,
        quantity: "10",
        toBinId: null,
        lots: [{ number: "L-1", quantity: "10" }],
      },
    ],
  });
  await ok(owner, "POST", `${inv}/documents/${receipt.id}/post`, {});
  const [lot] = await db
    .select()
    .from(lotTable)
    .where(
      and(eq(lotTable.workspaceId, workspaceId), eq(lotTable.number, "L-1")),
    );
  const lotId = lot?.id ?? "";
  await ok(owner, "POST", `${inv}/adjustments`, {
    itemId,
    siteId,
    binId: null,
    mode: "remove",
    quantity: "4",
    reasonId: reason?.id,
    lots: [{ lotId, quantity: "4" }],
  });
  const onHand = async () => {
    const rows = await db
      .select({ onHand: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.lotId, lotId));
    return rows.reduce((sum, row) => sum + Number(row.onHand), 0);
  };
  return {
    owner,
    member,
    lotId,
    onHand,
    request,
    ok,
    path: `/lots/${workspaceId}/lots/${lotId}/scraps`,
  };
}

describe("undo a lot's scrap", () => {
  it("lists the scrap and puts the pieces back", async () => {
    const s = await scene();
    expect(await s.onHand()).toBe(6);
    const list = await s.ok(s.owner, "GET", s.path);
    expect(list.scraps).toHaveLength(1);
    expect(list.scraps[0]).toMatchObject({
      reason: "Damaged",
      canUndo: true,
    });
    expect(Number(list.scraps[0].quantity)).toBe(4);

    const after = await s.ok(
      s.owner,
      "POST",
      `${s.path}/${list.scraps[0].lineId}/undo`,
      { note: "Scrapped the wrong batch" },
    );
    expect(after.scraps).toHaveLength(0);
    expect(await s.onHand()).toBe(10);
  });

  it("needs stock:adjust to undo", async () => {
    const s = await scene();
    const member = await s.ok(s.member, "GET", s.path);
    expect(member.scraps[0].canUndo).toBe(false);
    const answer = await s.request(
      s.member,
      "POST",
      `${s.path}/${member.scraps[0].lineId}/undo`,
      { note: "No" },
    );
    expect(answer.status).toBe(403);
    expect(await s.onHand()).toBe(6);
  });
});
