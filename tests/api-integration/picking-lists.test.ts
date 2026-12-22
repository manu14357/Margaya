import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  itemTable,
  projectMemberTable,
  siteTable,
  taskItemTable,
  unitTable,
  workOrderTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { buildPickingList } from "../../apps/api/src/inventory-picking/pdf";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Picking lists: made for a task, picked line by line (safe to send twice),
// marked short or not found, assigned, finished, printed, and kept to the
// people who may see the task.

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
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const { user: stranger } = await createWorkspaceMember({ role: "owner" });
  for (const appKey of ["items", "inventory"]) {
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
      number: "P-1",
      kind: "part",
      name: "Bolt",
      unitId: unit?.id ?? "",
      tracking: "quantity",
    })
    .returning();
  const itemId = item?.id ?? "";
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const { app } = createApp();
  const request = async (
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
    const answer = await request(as, method, path, body);
    expect(answer.status, answer.text).toBeLessThan(300);
    return answer.json;
  };
  const bin = async (code: string) =>
    (
      await ok(owner, "POST", "/locations", {
        siteId,
        code,
        name: `Place ${code}`,
      })
    ).id as string;
  const shelf = await bin("A-1");
  const line = await bin("LINE");
  const receipt = await ok(owner, "POST", "/documents", {
    kind: "receipt",
    siteId,
    lines: [{ itemId, quantity: "10", toBinId: shelf }],
  });
  await ok(owner, "POST", `/documents/${receipt.id}/post`, {});

  const task = async (quantity: string, restricted = false) => {
    const { project, columns } = await createProjectFixture({ workspaceId });
    if (restricted) {
      await db
        .update(schema.projectTable)
        .set({ visibility: "restricted" })
        .where(eq(schema.projectTable.id, project.id));
      await db.insert(projectMemberTable).values({
        projectId: project.id,
        userId: owner.id,
        role: "member",
      });
    }
    const [row] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Assemble frame",
        status: "to-do",
        columnId: columns.todo.id,
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();
    await db
      .insert(taskItemTable)
      .values({ taskId: row?.id ?? "", itemId, workspaceId, quantity });
    return row?.id ?? "";
  };
  return {
    owner,
    member,
    viewer,
    stranger,
    workspaceId,
    itemId,
    shelf,
    line,
    request,
    ok,
    task,
  };
}

describe("picking lists", () => {
  it("picks line by line, marks the rest and finishes", async () => {
    const s = await scene();
    const taskId = await s.task("6");
    const made = await s.ok(s.member, "POST", "/picking-lists", {
      taskId,
      toBinId: s.line,
    });
    expect(made.short).toEqual([]);
    const id = made.documentId as string;

    const board = await s.ok(s.viewer, "GET", "/picking-lists");
    expect(board.lists).toHaveLength(1);
    expect(board.lists[0]).toMatchObject({
      id,
      state: "to_pick",
      lines: 1,
      toPick: 1,
      task: expect.objectContaining({ title: "Assemble frame" }),
    });

    let document = await s.ok(s.viewer, "GET", `/documents/${id}`);
    expect(document.purpose).toBe("picking");
    expect(document.picking).toMatchObject({ toPick: 1, picked: 0 });
    const lineId = document.lines[0].id as string;
    expect(document.lines[0].pickState).toBe("to_pick");

    // Four found of six: four move, the rest stays as its own line, short.
    const path = `/picking-lists/${id}/lines/${lineId}`;
    document = await s.ok(s.member, "PUT", path, {
      result: "short",
      quantity: "4",
    });
    expect(document.status).toBe("in_transit");
    expect(document.picking).toMatchObject({ picked: 1, short: 1 });
    // Sent again (a device retrying): nothing more moves.
    document = await s.ok(s.member, "PUT", path, {
      result: "short",
      quantity: "4",
    });
    expect(document.lines).toHaveLength(2);
    expect(document.picking).toMatchObject({ picked: 1, short: 1 });
    const rest = document.lines.find(
      (entry: Json) => entry.pickState === "short",
    );
    expect(Number(rest.quantity)).toBe(2);

    // A moved line can't be marked; the rest can, and back again.
    expect(
      (await s.request(s.member, "PUT", path, { result: "no_stock" })).status,
    ).toBe(409);
    const restPath = `/picking-lists/${id}/lines/${rest.id}`;
    document = await s.ok(s.member, "PUT", restPath, { result: "no_stock" });
    expect(document.picking).toMatchObject({ noStock: 1, short: 0 });
    document = await s.ok(s.member, "PUT", restPath, { result: "no_stock" });
    expect(document.picking.noStock).toBe(1);
    document = await s.ok(s.member, "PUT", restPath, { result: "to_pick" });
    expect(document.picking).toMatchObject({ toPick: 1, noStock: 0 });
    expect(
      (await s.request(s.member, "PUT", restPath, { result: "short" })).status,
    ).toBe(400);

    const spec = await buildPickingList(
      {
        userId: s.owner.id,
        workspaceId: s.workspaceId,
        hiddenProjectIds: new Set(),
      },
      id,
    );
    expect(spec.fileName).toContain("picking-list-");

    await s.ok(s.member, "POST", `/documents/${id}/finish`, {});
    const done = await s.ok(s.viewer, "GET", "/picking-lists?state=done");
    expect(done.lists[0]).toMatchObject({ id, state: "done", picked: 1 });
    expect((await s.ok(s.viewer, "GET", "/picking-lists")).lists).toHaveLength(
      0,
    );
  });

  it("assigns a picker, only a member and only with stock:move", async () => {
    const s = await scene();
    const taskId = await s.task("2");
    const { documentId } = await s.ok(s.owner, "POST", "/picking-lists", {
      taskId,
      toBinId: s.line,
      assigneeId: s.member.id,
    });
    const mine = await s.ok(s.member, "GET", "/picking-lists?assignee=me");
    expect(mine.lists.map((list: Json) => list.id)).toEqual([documentId]);
    expect(
      (await s.ok(s.owner, "GET", "/picking-lists?assignee=me")).lists,
    ).toHaveLength(0);

    const path = `/picking-lists/${documentId}`;
    const document = await s.ok(s.owner, "PATCH", path, {
      assigneeId: s.owner.id,
    });
    expect(document.picking.assignee).toMatchObject({ id: s.owner.id });
    expect(
      (await s.request(s.owner, "PATCH", path, { assigneeId: s.stranger.id }))
        .status,
    ).toBe(400);
    expect(
      (await s.request(s.viewer, "PATCH", path, { assigneeId: null })).status,
    ).toBe(403);
    expect((await s.request(s.stranger, "GET", "/picking-lists")).status).toBe(
      403,
    );
  });

  it("keeps lists of hidden tasks out of sight", async () => {
    const s = await scene();
    const taskId = await s.task("2", true);
    const { documentId } = await s.ok(s.owner, "POST", "/picking-lists", {
      taskId,
      toBinId: s.line,
    });
    expect((await s.ok(s.owner, "GET", "/picking-lists")).lists).toHaveLength(
      1,
    );
    expect((await s.ok(s.member, "GET", "/picking-lists")).lists).toHaveLength(
      0,
    );
    expect(
      (
        await s.request(s.member, "PATCH", `/picking-lists/${documentId}`, {
          assigneeId: null,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await s.request(s.member, "POST", "/picking-lists", {
          taskId,
          toBinId: s.line,
        })
      ).status,
    ).toBe(404);
  });

  it("keeps to what the project role grants in a restricted project", async () => {
    const s = await scene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "production",
      enabled: true,
      enabledBy: s.owner.id,
    });
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "stocker",
      permission: JSON.stringify({
        project: ["read"],
        task: ["read"],
        stock: ["read", "move"],
      }),
    });
    const plain = await s.task("2", true);
    const ordered = await s.task("2", true);
    await db.insert(workOrderTable).values({
      workspaceId: s.workspaceId,
      number: "WO-1",
      taskId: ordered,
      itemId: s.itemId,
      status: "released",
      quantity: "2",
    });
    const joins = async (role: string) => {
      for (const taskId of [plain, ordered]) {
        const [task] = await db
          .select({ projectId: schema.taskTable.projectId })
          .from(schema.taskTable)
          .where(eq(schema.taskTable.id, taskId));
        const projectId = task?.projectId ?? "";
        await db
          .insert(projectMemberTable)
          .values({ projectId, userId: s.member.id, role })
          .onConflictDoUpdate({
            target: [projectMemberTable.projectId, projectMemberTable.userId],
            set: { role },
          });
      }
    };
    const make = async (taskId: string) =>
      (
        await s.request(s.member, "POST", "/picking-lists", {
          taskId,
          toBinId: s.line,
        })
      ).status;
    // Sees both, moves no stock there.
    await joins("viewer");
    expect(await make(plain)).toBe(403);
    expect(await make(ordered)).toBe(403);
    // Moves stock there, but reads no work orders.
    await joins("stocker");
    expect(await make(ordered)).toBe(403);
    const made = await s.ok(s.member, "POST", "/picking-lists", {
      taskId: plain,
      toBinId: s.line,
    });
    const path = `/picking-lists/${made.documentId}`;
    const { lines } = await s.ok(s.member, "GET", path);
    const pick = async () =>
      (
        await s.request(s.member, "PUT", `${path}/lines/${lines[0].id}`, {
          result: "picked",
        })
      ).status;
    const assign = async () =>
      (await s.request(s.member, "PATCH", path, { assigneeId: s.member.id }))
        .status;
    // A list that is there already: a project viewer reads it, no more.
    await joins("viewer");
    expect((await s.request(s.member, "GET", path)).status).toBe(200);
    expect(await assign()).toBe(403);
    expect(await pick()).toBe(403);
    const kept = await s.ok(s.owner, "GET", path);
    expect(kept.picking).toMatchObject({ toPick: 1, assignee: null });
    await joins("stocker");
    expect(await assign()).toBe(200);
    expect(await pick()).toBe(200);
    // Past the rights: this order has no site to pick at.
    await joins("member");
    expect(await make(ordered)).toBe(422);
  });

  it("needs a place for a task, and stock to pick", async () => {
    const s = await scene();
    const taskId = await s.task("2");
    expect(
      (await s.request(s.member, "POST", "/picking-lists", { taskId })).status,
    ).toBe(400);
    // All the stock is where it should go already: nothing to pick.
    expect(
      (
        await s.request(s.member, "POST", "/picking-lists", {
          taskId,
          toBinId: s.shelf,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await s.request(s.viewer, "POST", "/picking-lists", {
          taskId,
          toBinId: s.line,
        })
      ).status,
    ).toBe(403);
  });
});
