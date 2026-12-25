import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryLocationTable,
  itemMethodOperationTable,
  processTable,
  productionReasonTable,
  projectMemberTable,
  projectTable,
  recordEventTable,
  registerItemTable,
  siteTable,
  taskTable,
  workOrderOperationTable,
  workOrderTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import {
  floorScene,
  type Json,
  ok,
  operationRow,
  orderRow,
  refused,
  type User,
} from "./helpers/production-floor";

// Work orders through the real routes: who may, what is refused and why, and
// that two people at once can't do the same thing twice.

beforeEach(async () => {
  await resetTestDatabase();
});

type Scene = Awaited<ReturnType<typeof floorScene>>;

const tools = (s: Scene) => {
  const call = (
    method: string,
    path: string,
    body?: Json,
    as: User = s.owner,
  ) => s.request(as, method, `/production/${s.workspaceId}${path}`, body);
  const get = async (id: string, as?: User) =>
    ok(await call("GET", `/orders/${id}`, undefined, as));
  const move = (id: string, action: string, body: Json = {}, as?: User) =>
    call("POST", `/orders/${id}/${action}`, body, as);
  const draft = async (values: Json = {}) =>
    ok(
      await call("POST", "/orders", {
        itemId: s.itemId,
        quantity: "10",
        ...values,
      }),
    );
  return { call, get, move, draft };
};

const RELEASE = {
  acknowledgedWarnings: ["material_short", "item_not_released"],
};

describe("the life of an order", () => {
  it("goes from draft to closed and offers only what fits", async () => {
    const s = await floorScene();
    const { call, get, move, draft } = tools(s);
    const order = await draft({ dueDate: "2027-03-01", priority: "high" });
    const before = await get(order.id);
    expect(before).toMatchObject({ status: "draft", priority: "high" });
    expect(before.allowedActions).toEqual(
      expect.arrayContaining(["release", "update", "delete", "copy_method"]),
    );
    expect(before.allowedActions).not.toContain("complete");

    await ok(await move(order.id, "release", RELEASE));
    expect((await get(order.id)).allowedActions).not.toContain("delete");
    expect((await move(order.id, "release", RELEASE)).status).toBe(409);
    await ok(await move(order.id, "pause"));
    expect((await move(order.id, "complete")).status).toBe(409);
    await ok(await move(order.id, "resume"));
    expect((await orderRow(order.id)).status).toBe("released");

    expect(await refused(await move(order.id, "complete"))).toMatchObject({
      status: 422,
      codes: ["nothing_completed"],
    });
    const done = await ok(
      await move(order.id, "complete", {
        quantity: "10",
        acknowledgedWarnings: ["material_short"],
      }),
    );
    expect(done).toMatchObject({ status: "completed" });
    expect(Number(done.completedQuantity)).toBe(10);
    expect(Number(done.receivedQuantity)).toBe(10);
    expect(new Set(done.operations.map((one: Json) => one.status))).toEqual(
      new Set(["done"]),
    );

    await ok(await move(order.id, "reopen"));
    expect((await orderRow(order.id)).status).toBe("in_progress");
    await ok(await move(order.id, "complete"));
    const closed = await ok(await move(order.id, "close"));
    expect(closed.status).toBe("closed");
    expect(closed.allowedActions).toEqual(["duplicate"]);
    expect((await move(order.id, "reopen")).status).toBe(409);
    expect(
      (await call("PATCH", `/orders/${order.id}`, { notes: "x" })).status,
    ).toBe(409);
  });

  it("stops a short finish, and lets a reason pass where the setting warns", async () => {
    const s = await floorScene();
    const { call, move } = tools(s);
    const short = { quantity: "4" };
    expect(
      await refused(await move(s.first.id, "complete", short)),
    ).toMatchObject({ status: 422, codes: ["complete_short"] });
    expect(Number((await orderRow(s.first.id)).completedQuantity)).toBe(0);
    await ok(await call("PATCH", "/settings", { finishShort: "warn" }));
    const asked = await refused(await move(s.first.id, "complete", short));
    expect(asked).toMatchObject({ status: 409, codes: ["complete_short"] });
    // A reason for an open instruction doesn't hide the missing pieces.
    const passed = await move(s.first.id, "complete", {
      ...short,
      overrideReason: "Checked by hand",
    });
    expect(await refused(passed)).toMatchObject({
      status: 409,
      codes: ["complete_short"],
    });
    await ok(
      await move(s.first.id, "complete", {
        ...short,
        acknowledgedWarnings: ["complete_short", "material_short"],
        shortReason: "Customer took fewer",
      }),
    );
    expect(await orderRow(s.first.id)).toMatchObject({ status: "completed" });
  });

  it("takes one of two people who press at the same time", async () => {
    const s = await floorScene();
    const { move, draft } = tools(s);
    const order = await draft();
    const both = await Promise.all([
      move(order.id, "release", RELEASE),
      move(order.id, "release", RELEASE),
    ]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    const key = { ...RELEASE, idempotencyKey: "complete-once-1" };
    const twice = [
      await move(order.id, "complete", { ...key, quantity: "10" }),
      await move(order.id, "complete", { ...key, quantity: "10" }),
    ];
    expect(twice.map(({ status }) => status)).toEqual([200, 200]);
    expect(Number((await orderRow(order.id)).completedQuantity)).toBe(10);
  });

  it("cancels with a reason after the warnings", async () => {
    const s = await floorScene();
    const { move, get } = tools(s);
    await ok(await s.good(s.owner, s.first.cut, "3"));
    const first = await refused(
      await move(s.first.id, "cancel", { reason: "Not needed" }),
    );
    const response =
      first.status === 409
        ? await move(s.first.id, "cancel", {
            reason: "Not needed",
            acknowledgedWarnings: first.codes,
          })
        : await s.request(s.owner, "GET", `${s.orders}/${s.first.id}`);
    expect(await ok(response)).toMatchObject({
      status: "cancelled",
      cancelReason: "Not needed",
    });
    expect((await get(s.first.id)).allowedActions).toEqual(["duplicate"]);
    expect((await operationRow(s.first.weld)).status).toBe("cancelled");
  });
});

describe("making orders", () => {
  it("splits a total into orders with a due date each", async () => {
    const s = await floorScene();
    const { call, get } = tools(s);
    const body = {
      itemId: s.itemId,
      total: "25",
      size: "10",
      firstDueDate: "2027-02-01",
      everyDays: 7,
      leadDays: 2,
      idempotencyKey: "series-once-1",
    };
    const { orders } = await ok(await call("POST", "/orders/series", body));
    const made = await Promise.all(
      (orders as Json[]).map((order) => get(order.id)),
    );
    expect(
      made.map((one) => [Number(one.quantity), one.startDate, one.dueDate]),
    ).toEqual([
      [10, "2027-01-30", "2027-02-01"],
      [10, "2027-02-06", "2027-02-08"],
      [5, "2027-02-13", "2027-02-15"],
    ]);
    const again = await ok(await call("POST", "/orders/series", body));
    expect(again.orders).toEqual(orders);
    expect(
      (await call("POST", "/orders/series", { ...body, size: "0.01" })).status,
    ).toBe(422);
  });

  it("makes a task the card, once, and a part for another order", async () => {
    const s = await floorScene();
    const { call, get, draft } = tools(s);
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: s.project.id,
        title: "Make brackets",
        status: "to-do",
        number: 900,
      })
      .returning();
    const taskId = task?.id ?? "";
    const empty = await ok(await call("GET", `/tasks/${taskId}/order`));
    expect(empty.order).toBeNull();
    const order = await draft({ taskId });
    expect(order.taskId).toBe(taskId);
    const shown = await ok(await call("GET", `/tasks/${taskId}/order`));
    expect(shown.order).toMatchObject({ id: order.id });
    const second = await call("POST", "/orders", {
      itemId: s.itemId,
      quantity: "1",
      taskId,
    });
    expect(second.status).toBe(409);

    const childItem = await s.item("ARM", { supply: "make" });
    const child = await draft({
      itemId: childItem,
      parentWorkOrderId: order.id,
    });
    expect((await get(child.id)).parent).toMatchObject({ id: order.id });
    expect((await get(order.id)).children).toEqual([
      expect.objectContaining({ id: child.id }),
    ]);
    const service = await s.item("ADVICE", { kind: "service" });
    expect(
      (await call("POST", "/orders", { itemId: service, quantity: "1" }))
        .status,
    ).toBe(422);
  });

  it("keeps the bin for finished goods that a new order names", async () => {
    const s = await floorScene();
    const { call, get, draft } = tools(s);
    const bin = async (code: string, siteId: string) => {
      const [row] = await db
        .insert(registerItemTable)
        .values({
          workspaceId: s.workspaceId,
          kind: "location",
          name: code,
          code,
        })
        .returning();
      const registerItemId = row?.id ?? "";
      await db
        .insert(inventoryLocationTable)
        .values({ registerItemId, workspaceId: s.workspaceId, siteId });
      return registerItemId;
    };
    const [other] = await db
      .insert(siteTable)
      .values({ workspaceId: s.workspaceId, code: "EAST", name: "East" })
      .returning();
    const here = await bin("FG-1", s.siteId);
    const there = await bin("FG-9", other?.id ?? "");
    const order = await draft({ outputBinId: here });
    expect((await get(order.id)).outputBin).toMatchObject({ id: here });
    for (const outputBinId of [there, "nope"]) {
      const refusal = await call("POST", "/orders", {
        itemId: s.itemId,
        quantity: "1",
        outputBinId,
      });
      expect(refusal.status).toBe(400);
    }
  });

  it("releases many, each on its own, and copies and deletes drafts", async () => {
    const s = await floorScene();
    const { call, get, draft } = tools(s);
    const one = await draft();
    const two = await draft();
    await db
      .update(workOrderOperationTable)
      .set({ instructionRequired: true })
      .where(
        and(
          eq(workOrderOperationTable.workOrderId, two.id),
          eq(workOrderOperationTable.name, "Cut"),
        ),
      );
    const { results } = await ok(
      await call("POST", "/orders/release", {
        orderIds: [one.id, two.id, "nope"],
        ...RELEASE,
      }),
    );
    expect(
      results.map((result: Json) => [
        result.released,
        result.problems.map((problem: Json) => problem.code),
        result.error,
      ]),
    ).toEqual([
      [true, [], null],
      [false, ["instruction_not_chosen", "item_not_released"], null],
      [false, [], "Work order not found"],
    ]);

    const copy = await ok(
      await call("POST", `/orders/${one.id}/duplicate`, { quantity: "3" }),
    );
    expect(await get(copy.id)).toMatchObject({ status: "draft" });
    expect((await call("DELETE", `/orders/${one.id}`)).status).toBe(409);
    expect((await call("DELETE", `/orders/${copy.id}?task=trash`)).status).toBe(
      204,
    );
    expect((await call("GET", `/orders/${copy.id}`)).status).toBe(404);
    const [card] = await db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, copy.taskId));
    expect(card?.deletedAt).not.toBeNull();
  });
});

describe("the operations of an order", () => {
  it("adds, changes, sorts and removes them without touching the item", async () => {
    const s = await floorScene();
    const { call, get, draft } = tools(s);
    const order = await draft();
    const path = `/orders/${order.id}/operations`;
    const { id } = await ok(
      await call("POST", path, {
        name: "Pack",
        steps: [{ kind: "pass_fail", label: "Box closed", required: true }],
        parameters: [{ key: "Tape", value: "50", unit: "mm" }],
      }),
    );
    await ok(await call("PATCH", `/operations/${id}`, { runMinutes: "3" }));
    let operations: Json[] = (await get(order.id)).operations;
    expect(operations.map((one) => one.name)).toEqual([
      "Cut",
      "Weld",
      "Paint",
      "Pack",
    ]);
    const pack = operations[3];
    expect(pack).toMatchObject({
      steps: [expect.objectContaining({ label: "Box closed" })],
      parameters: [expect.objectContaining({ key: "Tape" })],
    });
    const ids = operations.map((one) => one.id);
    const [cut, weld] = ids;
    // A loop would leave nobody able to start.
    expect(
      (await call("PATCH", `/operations/${cut}`, { dependsOn: [weld] })).status,
    ).toBe(422);
    await ok(
      await call("PUT", `${path}/order`, {
        ids: [ids[0], ids[2], ids[1], ids[3]],
      }),
    );
    expect((await call("PUT", `${path}/order`, { ids: [cut] })).status).toBe(
      422,
    );
    expect((await call("DELETE", `/operations/${id}`)).status).toBe(200);
    operations = (await get(order.id)).operations;
    expect(operations.map((one) => one.name)).toEqual(["Cut", "Paint", "Weld"]);
    expect(
      await db
        .select()
        .from(itemMethodOperationTable)
        .where(eq(itemMethodOperationTable.methodId, s.methodId)),
    ).toHaveLength(3);
    await ok(await call("POST", `/orders/${order.id}/copy-method`));
    expect(
      (await get(order.id)).operations.map((one: Json) => one.name),
    ).toEqual(["Cut", "Weld", "Paint"]);
  });

  it("sends good pieces back as a rework operation", async () => {
    const s = await floorScene();
    const { call, get } = tools(s);
    await ok(await s.good(s.owner, s.first.cut, "10"));
    await ok(await s.act(s.owner, s.first.cut, "finish"));
    await ok(await s.good(s.owner, s.first.weld, "6"));
    await ok(
      await s.act(s.owner, s.first.weld, "reports", {
        kind: "rework",
        quantity: "1",
      }),
    );
    const path = `/operations/${s.first.weld}/send-back`;
    expect(
      (
        await call("POST", `/operations/${s.first.cut}/send-back`, {
          quantity: "1",
        })
      ).status,
    ).toBe(409);
    expect(
      (await call("POST", path, { quantity: "5", name: "Fix" })).status,
    ).toBe(422);
    const { id } = await ok(
      await call("POST", path, { quantity: "2", name: "Fix the weld" }),
    );
    const weld = await operationRow(s.first.weld);
    // One of the two was reported as rework before.
    expect([Number(weld.goodQuantity), Number(weld.reworkedQuantity)]).toEqual([
      6, 2,
    ]);
    const rework = (await get(s.first.id)).operations.find(
      (one: Json) => one.id === id,
    );
    expect(rework).toMatchObject({
      name: "Fix the weld",
      reworkOfId: s.first.weld,
    });
    expect(Number(rework.targetQuantity)).toBe(2);
  });
});

describe("who may", () => {
  it("lets a viewer read and change nothing", async () => {
    const s = await floorScene();
    const { call, get, move, draft } = tools(s);
    const order = await draft();
    const vic = await addPerson(s.workspaceId, "Vic", "viewer");
    expect((await get(order.id, vic)).allowedActions).toEqual([]);
    const writes: [string, string, Json?][] = [
      ["POST", "/orders", { itemId: s.itemId, quantity: "1" }],
      ["POST", "/orders/series", { itemId: s.itemId, total: "2", size: "1" }],
      ["POST", "/orders/release", { orderIds: [order.id] }],
      ["PATCH", `/orders/${order.id}`, { notes: "x" }],
      ["DELETE", `/orders/${order.id}`],
      ["POST", `/orders/${order.id}/duplicate`, {}],
      ["POST", `/orders/${order.id}/copy-method`],
      ["POST", `/orders/${order.id}/operations`, { name: "x" }],
      ["PATCH", `/operations/${s.first.cut}`, { name: "x" }],
      ["DELETE", `/operations/${s.first.cut}`],
      ["POST", `/operations/${s.first.cut}/send-back`, { quantity: "1" }],
      ["PATCH", "/settings", { autoFinish: true }],
      ["POST", "/reasons", { kind: "scrap", name: "Dent" }],
      ["PUT", `/settings/columns/${s.project.id}`, { columns: {} }],
    ];
    for (const [method, path, body] of writes) {
      const { status } = await call(method, path, body, vic);
      expect([method, path, status]).toEqual([method, path, 403]);
    }
    for (const action of [
      "release",
      "pause",
      "resume",
      "complete",
      "reopen",
      "close",
      "cancel",
    ]) {
      const { status } = await move(order.id, action, {}, vic);
      expect([action, status]).toEqual([action, 403]);
    }
    // A member makes orders, but ends none of them.
    const mia = await addPerson(s.workspaceId, "Mia", "member");
    await ok(await move(order.id, "release", RELEASE, mia));
    expect((await move(order.id, "cancel", {}, mia)).status).toBe(403);
    expect((await call("PATCH", "/settings", {}, mia)).status).toBe(403);
  });

  it("hides the orders of a private project, also in lists and links", async () => {
    const s = await floorScene();
    const { call, get, draft } = tools(s);
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const secret = await draft({ projectId: project.id });
    const child = await draft({ parentWorkOrderId: secret.id });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    await db
      .insert(projectMemberTable)
      .values({ projectId: project.id, userId: s.owner.id, role: "manager" })
      .onConflictDoNothing();
    const mia = await addPerson(s.workspaceId, "Mia", "member");
    const [operation] = await db
      .select()
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, secret.id));
    const hidden: [string, string, Json?][] = [
      ["GET", `/orders/${secret.id}`],
      ["GET", `/orders/${secret.id}/check`],
      ["GET", `/orders/${secret.id}/made-parts`],
      ["PATCH", `/orders/${secret.id}`, { notes: "x" }],
      ["POST", `/orders/${secret.id}/release`, {}],
      ["POST", `/orders/${secret.id}/duplicate`, {}],
      ["PATCH", `/operations/${operation?.id}`, { name: "x" }],
    ];
    for (const [method, path, body] of hidden) {
      const { status } = await call(method, path, body, mia);
      expect([method, path, status]).toEqual([method, path, 404]);
    }
    expect(
      (await call("GET", `/settings/columns/${project.id}`, undefined, mia))
        .status,
    ).toBe(404);
    expect(
      (await call("GET", `/tasks/${secret.taskId}/order`, undefined, mia))
        .status,
    ).toBe(404);
    const list = await ok(await call("GET", "/orders", undefined, mia));
    expect(list.orders.map((order: Json) => order.id)).not.toContain(secret.id);
    expect((await get(child.id, mia)).parent).toBeNull();
    const { results } = await ok(
      await call("POST", "/orders/release", { orderIds: [secret.id] }, mia),
    );
    expect(results[0]).toMatchObject({
      number: null,
      error: "Work order not found",
    });
  });

  it("keeps other workspaces out and goes with the app", async () => {
    const s = await floorScene();
    const { call, draft } = tools(s);
    const other = await createWorkspaceMember({ role: "owner" });
    expect(
      (await call("GET", `/orders/${s.first.id}`, undefined, other.user))
        .status,
    ).toBe(404);
    expect((await call("GET", "/orders", undefined, other.user)).status).toBe(
      403,
    );
    await db.insert(workspaceAppTable).values(
      (["items", "production"] as const).map((appKey) => ({
        workspaceId: other.workspace.id,
        appKey,
        enabled: true,
        enabledBy: other.user.id,
      })),
    );
    const across = await s.request(
      other.user,
      "GET",
      `/production/${other.workspace.id}/orders/${s.first.id}`,
    );
    expect(across.status).toBe(404);
    const foreignItem = await s.request(
      other.user,
      "POST",
      `/production/${other.workspace.id}/orders`,
      { itemId: s.itemId, quantity: "1" },
    );
    expect(foreignItem.status).toBeGreaterThanOrEqual(400);
    await draft();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "production"),
        ),
      );
    expect((await call("GET", "/orders")).status).toBe(403);
  });
});

describe("what an order holds on to", () => {
  it("never releases an order whose task goes to the trash meanwhile", async () => {
    const s = await floorScene();
    const { draft, move } = tools(s);
    for (let round = 0; round < 4; round++) {
      const order = await draft();
      const [released, trashed] = await Promise.all([
        move(order.id, "release", RELEASE),
        s.request(s.owner, "DELETE", `/task/${order.taskId}`),
      ]);
      const ok = [released.status, trashed.status].filter(
        (status) => status === 200,
      );
      expect(ok.length, `${released.status} ${trashed.status}`).toBeLessThan(2);
      const [card] = await db
        .select()
        .from(taskTable)
        .where(eq(taskTable.id, order.taskId));
      const { status } = await orderRow(order.id);
      expect(card?.deletedAt !== null && status === "released").toBe(false);
    }
  });

  it("asks before cancelling under somebody who is working on it", async () => {
    const s = await floorScene();
    const { move } = tools(s);
    await ok(await s.act(s.owner, s.first.cut, "start"));
    const asked = await refused(await move(s.first.id, "cancel"));
    expect(asked).toMatchObject({
      status: 409,
      codes: expect.arrayContaining(["operations_running"]),
    });
    const cancelled = await ok(
      await move(s.first.id, "cancel", { acknowledgedWarnings: asked.codes }),
    );
    expect(cancelled.status).toBe("cancelled");
  });

  it("keeps its task, project, work center, process and item", async () => {
    const s = await floorScene();
    const { draft, move } = tools(s);
    await db
      .insert(workspaceAppTable)
      .values({
        workspaceId: s.workspaceId,
        appKey: "maintenance",
        enabled: true,
        enabledBy: s.owner.id,
      })
      .onConflictDoNothing();
    const del = (path: string) => s.request(s.owner, "DELETE", path);
    const held = await del(`/task/${s.first.taskId}`);
    expect(held.status).toBe(409);
    expect(await held.text()).toContain("Cancel the order first");
    expect((await del(`/project/${s.project.id}`)).status).toBe(409);
    expect(
      await ok(await del(`/maintenance/work-centers/${s.saw}`)),
    ).toMatchObject({
      deleted: false,
      references: expect.arrayContaining([{ key: "work_orders", count: 1 }]),
    });
    expect((await del(`/items/item/${s.itemId}`)).status).toBe(409);
    const [process] = await db
      .insert(processTable)
      .values({ workspaceId: s.workspaceId, name: "Sawing" })
      .returning();
    await db
      .update(workOrderOperationTable)
      .set({ processId: process?.id })
      .where(eq(workOrderOperationTable.id, s.first.cut));
    expect((await del(`/maintenance/processes/${process?.id}`)).status).toBe(
      409,
    );

    const order = await draft();
    expect((await del(`/task/${order.taskId}`)).status).toBe(200);
    const cancel = await refused(await move(s.first.id, "cancel"));
    if (cancel.status === 409) {
      await ok(
        await move(s.first.id, "cancel", {
          acknowledgedWarnings: cancel.codes,
        }),
      );
    }
    expect((await del(`/task/${s.first.taskId}`)).status).toBe(200);
  });
});

describe("settings and reasons", () => {
  it("sends the card where the project's column says", async () => {
    const s = await floorScene();
    const { call, draft, move } = tools(s);
    const path = `/settings/columns/${s.project.id}`;
    const columns = await ok(await call("GET", path));
    expect(columns.statuses).toHaveLength(7);
    const last = columns.columns.at(-1);
    await ok(await call("PUT", path, { columns: { released: last.id } }));
    expect(
      (await call("PUT", path, { columns: { released: "nope" } })).status,
    ).toBe(422);
    const order = await draft();
    await ok(await move(order.id, "release", RELEASE));
    const [task] = await db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, order.taskId));
    expect(task?.columnId).toBe(last.id);
    await ok(await call("PUT", path, { columns: { released: null } }));

    const saved = await ok(
      await call("PATCH", "/settings", {
        startEarly: "warn",
        overCompletionTolerancePct: "5",
      }),
    );
    expect(saved).toMatchObject({ startEarly: "warn" });
    expect(Number(saved.overCompletionTolerancePct)).toBe(5);
    expect(
      (await call("PATCH", "/settings", { overIssueTolerancePct: "101" }))
        .status,
    ).toBe(400);
  });

  it("keeps a reason that was used", async () => {
    const s = await floorScene();
    const { call } = tools(s);
    const dent = await ok(
      await call("POST", "/reasons", { kind: "scrap", name: "Dent" }),
    );
    expect(
      (await call("POST", "/reasons", { kind: "scrap", name: "Dent" })).status,
    ).toBe(409);
    await ok(
      await s.act(s.owner, s.first.cut, "reports", {
        kind: "scrap",
        quantity: "1",
        reasonId: dent.id,
      }),
    );
    expect((await call("DELETE", `/reasons/${dent.id}`)).status).toBe(409);
    await ok(await call("PATCH", `/reasons/${dent.id}`, { active: false }));
    const spare = await ok(
      await call("POST", "/reasons", { kind: "rework", name: "Burr" }),
    );
    expect((await call("DELETE", `/reasons/${spare.id}`)).status).toBe(204);
    expect(await db.select().from(productionReasonTable)).toHaveLength(1);
  });
});

describe("as a record of the workspace", () => {
  it("is found, exported, printed and has a history without costs", async () => {
    const s = await floorScene();
    const { get } = tools(s);
    const order = await get(s.first.id);
    const records = `/workspace/${s.workspaceId}/records`;
    const csv = await s.request(
      s.owner,
      "GET",
      `${records}/work_order/export?status=released`,
    );
    const text = await csv.text();
    expect([csv.status, text.includes(order.number)]).toEqual([200, true]);
    expect(text.toLowerCase()).not.toContain("cost");
    const pdf = await s.request(
      s.owner,
      "GET",
      `${records}/work_order/${s.first.id}/pdf/traveler`,
    );
    expect(pdf.status).toBe(200);
    expect(
      Buffer.from(await pdf.arrayBuffer())
        .subarray(0, 4)
        .toString(),
    ).toBe("%PDF");
    const events = await db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, s.first.id));
    expect(events.length).toBeGreaterThan(1);
    expect(JSON.stringify(events).toLowerCase()).not.toContain("cost");
    expect(
      await db
        .select()
        .from(workOrderTable)
        .where(eq(workOrderTable.id, s.first.id)),
    ).toHaveLength(1);
  });
});
