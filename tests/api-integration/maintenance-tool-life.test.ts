import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  itemTable,
  notificationTable,
  taskTable,
  unitTable,
  workOrderOperationTable,
  workOrderTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { countOperationUses } from "../../apps/api/src/tool/life";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Tool life counters: a limit, uses counted by hand and from an operation's
// reported pieces, the due notice at 90 % (once), the block at the limit,
// allowing it past with a reason (managers only), and the reset.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: answers read as plain JSON
type Json = Record<string, any>;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "maintenance",
    enabled: true,
    enabledBy: owner.id,
  });
  const { app } = createApp();
  const call = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    const res = await app.request(`/api/maintenance${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text) as Json;
    } catch {
      json = { message: text };
    }
    return { status: res.status, json, text };
  };
  const w = `/workspace/${workspace.id}`;
  return { owner, member, viewer, workspace, call, w };
}

describe("tool life", () => {
  it("counts uses, warns once at 90 %, blocks at the limit and resets", async () => {
    const s = await scene();
    const made = await s.call(s.owner, "POST", `${s.w}/tools`, {
      name: "End mill 6 mm",
      lifeLimit: 10,
    });
    expect(made.status, made.text).toBe(201);
    const tool = made.json;
    expect(tool.life).toMatchObject({
      limit: 10,
      used: 0,
      remaining: 10,
      dueAt: 9,
      state: "ok",
      override: null,
    });
    const uses = `/tools/${tool.id}/uses`;

    // Viewers can't count; members can.
    expect((await s.call(s.viewer, "POST", uses, { quantity: 1 })).status).toBe(
      403,
    );
    expect((await s.call(s.member, "POST", uses, { quantity: 0 })).status).toBe(
      400,
    );
    const eight = await s.call(s.member, "POST", uses, {
      quantity: 8,
      note: "Batch 1",
    });
    expect(eight.status, eight.text).toBe(200);
    expect(eight.json.life).toMatchObject({ used: 8, state: "ok" });
    expect(eight.json.lifeLog[0]).toMatchObject({
      kind: "use",
      quantity: 8,
      usedAfter: 8,
      note: "Batch 1",
    });

    const notices = () =>
      db
        .select()
        .from(notificationTable)
        .where(eq(notificationTable.type, "tool_life_due"));
    const due = await s.call(s.member, "POST", uses, { quantity: 1 });
    expect(due.json.life.state).toBe("due");
    // The owner manages tools; the member does not.
    const sent = await notices();
    expect(sent.map((row) => row.userId)).toEqual([s.owner.id]);

    const spent = await s.call(s.member, "POST", uses, { quantity: 1 });
    expect(spent.json.life).toMatchObject({
      used: 10,
      remaining: 0,
      state: "spent",
    });
    expect(await notices()).toHaveLength(1);

    // At the limit it can't go out.
    const lend = () =>
      s.call(s.member, "POST", `/tools/${tool.id}/check-out`, {
        holderKind: "member",
        userId: s.member.id,
      });
    const blocked = await lend();
    expect(blocked.status).toBe(422);
    expect(blocked.text).toContain("life limit");

    // Only someone who manages tools allows it past, with a reason.
    const override = `/tools/${tool.id}/life/override`;
    expect(
      (await s.call(s.member, "POST", override, { reason: "Last batch" }))
        .status,
    ).toBe(403);
    expect(
      (await s.call(s.owner, "POST", override, { reason: " " })).status,
    ).toBe(400);
    const allowed = await s.call(s.owner, "POST", override, {
      reason: "Finish order 12, regrind after",
    });
    expect(allowed.status, allowed.text).toBe(200);
    expect(allowed.json.life).toMatchObject({
      state: "overridden",
      override: { reason: "Finish order 12, regrind after" },
    });
    expect((await lend()).status).toBe(200);
    expect(
      (await s.call(s.member, "POST", `/tools/${tool.id}/check-in`, {})).status,
    ).toBe(200);

    // Reset after regrinding: count, notice and override start again.
    const reset = `/tools/${tool.id}/life/reset`;
    expect((await s.call(s.member, "POST", reset, {})).status).toBe(403);
    const fresh = await s.call(s.owner, "POST", reset, { note: "Reground" });
    expect(fresh.status, fresh.text).toBe(200);
    expect(fresh.json.life).toMatchObject({
      used: 0,
      state: "ok",
      override: null,
    });
    expect(fresh.json.lifeLog[0]).toMatchObject({
      kind: "reset",
      quantity: 10,
      usedAfter: 0,
      note: "Reground",
    });
    await s.call(s.member, "POST", uses, { quantity: 9 });
    expect(await notices()).toHaveLength(2);

    // A correction counts back, never below zero.
    const back = await s.call(s.member, "POST", uses, { quantity: -50 });
    expect(back.json.life.used).toBe(0);
  });

  it("lets only tool managers count a spent tool back below its limit", async () => {
    const s = await scene();
    const tool = (
      await s.call(s.owner, "POST", `${s.w}/tools`, {
        name: "Drill 5 mm",
        lifeLimit: 10,
      })
    ).json;
    const uses = (as: User, quantity: number) =>
      s.call(as, "POST", `/tools/${tool.id}/uses`, { quantity });
    const life = async () =>
      (await s.call(s.owner, "GET", `/tools/${tool.id}`)).json;
    expect((await uses(s.member, 12)).json.life.state).toBe("spent");
    // Still at its limit after the correction: a member may.
    expect((await uses(s.member, -1)).json.life.used).toBe(11);
    for (const quantity of [-2, -500]) {
      const refused = await uses(s.member, quantity);
      expect(refused.status, refused.text).toBe(403);
    }
    // Nothing of the refused ones was kept.
    const after = await life();
    expect(after.life).toMatchObject({ used: 11, state: "spent" });
    expect(after.lifeLog).toHaveLength(2);
    const managed = await uses(s.owner, -2);
    expect(managed.status, managed.text).toBe(200);
    expect(managed.json.life).toMatchObject({ used: 9, state: "due" });
    // Below the limit a member corrects a miscount as before.
    expect((await uses(s.member, -1)).json.life.used).toBe(8);
  });

  it("counts an operation's reported pieces on the tools out to its order", async () => {
    const s = await scene();
    const workspaceId = s.workspace.id;
    const { project } = await createProjectFixture({ workspaceId });
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: project.id,
        title: "Mill brackets",
        number: 1,
        status: "to-do",
        position: 1,
      })
      .returning();
    const [unit] = await db
      .insert(unitTable)
      .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
      .returning();
    const item = async (number: string, kind: string) => {
      const [row] = await db
        .insert(itemTable)
        .values({
          workspaceId,
          number,
          kind,
          name: number,
          unitId: unit?.id as string,
        })
        .returning();
      return row?.id as string;
    };
    const millItem = await item("MILL-6", "tool");
    const drillItem = await item("DRILL-3", "tool");
    const part = await item("BRACKET", "part");
    const [order] = await db
      .insert(workOrderTable)
      .values({
        workspaceId,
        number: "WO-1",
        taskId: task?.id as string,
        itemId: part,
        status: "released",
        quantity: "100",
      })
      .returning();
    const [operation] = await db
      .insert(workOrderOperationTable)
      .values({
        workspaceId,
        workOrderId: order?.id as string,
        name: "Mill",
        targetQuantity: "100",
        tools: [
          {
            itemId: millItem,
            number: "MILL-6",
            name: "MILL-6",
            quantity: "1",
            note: null,
          },
        ],
      })
      .returning();
    const mill = (
      await s.call(s.owner, "POST", `${s.w}/tools`, {
        name: "Mill 6 mm",
        itemId: millItem,
        lifeLimit: 500,
      })
    ).json;
    const drill = (
      await s.call(s.owner, "POST", `${s.w}/tools`, {
        name: "Drill 3 mm",
        itemId: drillItem,
      })
    ).json;
    for (const tool of [mill, drill]) {
      const out = await s.call(s.owner, "POST", `/tools/${tool.id}/check-out`, {
        holderKind: "work_order",
        workOrderId: order?.id,
      });
      expect(out.status, out.text).toBe(200);
    }
    const report = (quantity: string) =>
      countOperationUses({
        workspaceId,
        workOrderId: order?.id as string,
        operationId: operation?.id as string,
        quantity,
        userId: s.member.id,
      });
    expect(await report("12")).toBe(1);
    expect(await report("-2")).toBe(1);
    const read = async (id: string) =>
      (await s.call(s.owner, "GET", `/tools/${id}`)).json;
    const counted = await read(mill.id);
    expect(counted.life.used).toBe(10);
    expect(counted.lifeLog[1]).toMatchObject({
      kind: "use",
      quantity: 12,
      workOrder: { id: order?.id, number: "WO-1" },
    });
    // The drill is out to the order but not named on the operation.
    expect((await read(drill.id)).life.used).toBe(0);
    // Back in the crib: no longer counted.
    await s.call(s.owner, "POST", `/tools/${mill.id}/check-in`, {});
    expect(await report("5")).toBe(0);
    expect((await read(mill.id)).life.used).toBe(10);
    // Maintenance off: nothing counted.
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, workspaceId),
          eq(workspaceAppTable.appKey, "maintenance"),
        ),
      );
    expect(await report("5")).toBe(0);
  });
});
