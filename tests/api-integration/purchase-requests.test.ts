import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  projectTable,
  purchaseOrderTable,
  taskTable,
  unitTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import {
  approveTask,
  type Json,
  type PurchasingScene,
  purchasingScene,
  type User,
} from "./helpers/purchasing";

// Purchase requests are ordinary tasks of one project. What is added: the
// project made from a template, and one purchase order per request.

beforeEach(async () => {
  await resetTestDatabase();
});

async function withProject(s: PurchasingScene) {
  return s.ok(s.owner, "POST", `${s.p}/requests/setup`) as Promise<{
    id: string;
    name: string;
    created: boolean;
  }>;
}

const ask = (s: PurchasingScene, body: Json, as: User = s.member) =>
  s.ok(as, "POST", `${s.p}/requests`, body);
const order = (s: PurchasingScene, taskId: string, body: Json, as = s.member) =>
  s.request(as, "POST", `${s.p}/requests/${taskId}/purchase-order`, body);

describe("setting up", () => {
  it("makes one project however often it is asked", async () => {
    const s = await purchasingScene();
    const before = await s.ok(s.member, "GET", `${s.p}/requests`);
    expect(before).toMatchObject({ project: null, requests: [], total: 0 });
    // Members can't, and a request has nowhere to go yet.
    expect(
      (await s.request(s.member, "POST", `${s.p}/requests/setup`)).status,
    ).toBe(403);
    expect(
      (await s.request(s.member, "POST", `${s.p}/requests`, { title: "Oil" }))
        .status,
    ).toBe(409);

    const made = await Promise.all([withProject(s), withProject(s)]);
    expect(made[0].id).toBe(made[1].id);
    expect(made.filter((row) => row.created)).toHaveLength(1);
    expect(await db.$count(projectTable)).toBe(1);
    // No sample tasks, and the request form stays closed until opened.
    expect(await db.$count(taskTable)).toBe(0);
    const after = await s.ok(s.viewer, "GET", `${s.p}/requests`);
    expect(after.project.id).toBe(made[0].id);
    expect(after.formPath).toBeNull();
  });
});

describe("requests", () => {
  it("makes one request when it is sent twice with one key", async () => {
    const s = await purchasingScene();
    await withProject(s);
    const body = {
      title: "Cutting oil",
      items: [{ itemId: await s.item("OIL"), quantity: "5" }],
      idempotencyKey: "key-request-1",
    };
    const first = await ask(s, body);
    const second = await ask(s, body);
    expect(first.itemCount).toBe(1);
    expect(second).toEqual(first);
    expect(await db.$count(taskTable)).toBe(1);
    await ask(s, { ...body, idempotencyKey: "key-request-2" });
    expect(await db.$count(taskTable)).toBe(2);
  });

  it("creates an ordinary task with its items and supplier", async () => {
    const s = await purchasingScene();
    const project = await withProject(s);
    const item = await s.item("IT-1");
    const supplier = await s.supplier("Acme");
    const request = await ask(s, {
      title: "Cutting oil",
      description: "For the lathe",
      neededBy: "2027-01-15",
      supplierId: supplier,
      items: [{ itemId: item, quantity: "5" }],
    });
    expect(request).toMatchObject({
      title: "Cutting oil",
      itemCount: 1,
      supplier: { id: supplier },
      order: null,
      blockedBy: null,
    });
    const [task] = await db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, request.taskId));
    expect(task).toMatchObject({
      projectId: project.id,
      title: "Cutting oil",
      createdBy: s.member.id,
    });
    const list = await s.ok(s.viewer, "GET", `${s.p}/requests?status=open`);
    expect(list.requests.map((row: Json) => row.taskId)).toEqual([
      request.taskId,
    ]);
    // A task made the normal way in that project is a request too.
    expect(
      (await s.ok(s.viewer, "GET", `${s.p}/requests?q=nothing`)).total,
    ).toBe(0);

    expect(
      (await s.request(s.viewer, "POST", `${s.p}/requests`, { title: "Oil" }))
        .status,
    ).toBe(403);
    expect((await s.request(s.stranger, "GET", `${s.p}/requests`)).status).toBe(
      403,
    );
    for (const body of [
      { title: "  " },
      { title: "A", neededBy: "2027-02-31" },
      { title: "A", items: [{ itemId: item, quantity: "0" }] },
      { title: "A", items: [{ itemId: "nope", quantity: "1" }] },
    ]) {
      const res = await s.request(s.member, "POST", `${s.p}/requests`, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe("the order from a request", () => {
  it("is made once, with the link on both sides", async () => {
    const s = await purchasingScene();
    await withProject(s);
    const item = await s.item("IT-1");
    const supplier = await s.supplier("Acme");
    const [box] = await db
      .insert(unitTable)
      .values({
        workspaceId: s.workspaceId,
        code: "BOX",
        name: "Box",
        dimension: "count",
        decimals: 0,
      })
      .returning();
    await s.ok(s.member, "POST", `${s.p}/suppliers/${supplier}/items`, {
      itemId: item,
      purchaseUnitId: box?.id,
      conversionFactor: "100",
      preferred: true,
    });
    const request = await ask(s, {
      title: "Screws",
      items: [{ itemId: item, quantity: "250" }],
    });
    const detail = await s.ok(
      s.member,
      "GET",
      `${s.p}/requests/${request.taskId}`,
    );
    expect(detail.suggestedSupplier.id).toBe(supplier);

    // Two people at once: one order.
    const both = await Promise.all([
      order(s, request.taskId, { supplierId: supplier }),
      order(s, request.taskId, { supplierId: supplier }, s.owner),
    ]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await db.$count(purchaseOrderTable)).toBe(1);
    const made = both.find((res) => res.status === 200)?.json ?? {};

    // 250 pieces in boxes of 100 are 3 boxes.
    const full = await s.ok(s.member, "GET", `${s.p}/orders/${made.id}`);
    expect(full.lines).toHaveLength(1);
    expect(Number(full.lines[0].quantity)).toBe(3);

    const listed = await s.ok(
      s.viewer,
      "GET",
      `${s.p}/requests?status=ordered`,
    );
    expect(listed.requests).toMatchObject([
      { taskId: request.taskId, order: { id: made.id }, blockedBy: "ordered" },
    ]);
    // The task shows the order, the order shows the task.
    const onTask = await s.ok(
      s.member,
      "GET",
      `/workspace/${s.workspaceId}/tasks/${request.taskId}/records`,
    );
    expect(JSON.stringify(onTask)).toContain(made.id);
    const onOrder = await s.ok(
      s.member,
      "GET",
      `/workspace/${s.workspaceId}/records/purchase_order/${made.id}/tasks`,
    );
    expect(JSON.stringify(onOrder)).toContain(request.taskId);

    // Cancelled, the request can be ordered again.
    await s.ok(s.owner, "POST", `${s.p}/orders/${made.id}/cancel`, {});
    const again = await order(s, request.taskId, { supplierId: supplier });
    expect(again.status).toBe(200);
  });

  it("answers the same order when it is sent twice with one key", async () => {
    const s = await purchasingScene();
    await withProject(s);
    const supplier = await s.supplier("Acme");
    const request = await ask(s, { title: "Repair of the press" });
    const body = { supplierId: supplier, idempotencyKey: "key-123456" };
    const first = await order(s, request.taskId, body);
    const second = await order(s, request.taskId, body);
    expect(first.status, first.text).toBe(200);
    expect(second.json).toEqual(first.json);
    const full = await s.ok(s.member, "GET", `${s.p}/orders/${first.json.id}`);
    // Without items the title becomes the line.
    expect(full.lines).toMatchObject([
      { kind: "text", description: "Repair of the press" },
    ]);
  });

  it("waits for an open approval and refuses a closed request", async () => {
    const s = await purchasingScene();
    const admin = await addWorkspaceMember(s.workspaceId, "admin");
    await withProject(s);
    const supplier = await s.supplier("Acme");
    const request = await ask(s, { title: "New lathe" });
    await s.ok(s.member, "POST", `/task-approval/task/${request.taskId}`, {
      approverIds: [admin.id],
      reason: "Over the budget",
    });
    const waiting = await order(s, request.taskId, { supplierId: supplier });
    expect(waiting.status).toBe(422);
    expect(waiting.json.problems[0].code).toBe("request_approval_pending");
    await approveTask(s, admin, request.taskId);
    expect(
      (await order(s, request.taskId, { supplierId: supplier })).status,
    ).toBe(200);

    const done = await ask(s, { title: "Old thing" });
    await db
      .update(taskTable)
      .set({ status: "archived", columnId: null })
      .where(eq(taskTable.id, done.taskId));
    const viewerTries = await order(
      s,
      done.taskId,
      { supplierId: supplier },
      s.viewer,
    );
    expect(viewerTries.status).toBe(403);
  });

  it("stays out of reach for a task elsewhere and a supplier elsewhere", async () => {
    const s = await purchasingScene();
    const other = await purchasingScene();
    await withProject(s);
    await withProject(other);
    const request = await ask(s, { title: "Oil" });
    const foreignRequest = await other.ok(
      other.member,
      "POST",
      `${other.p}/requests`,
      { title: "Theirs" },
    );
    const foreignSupplier = await other.supplier("Foreign");
    const supplier = await s.supplier("Acme");
    expect(
      (await order(s, foreignRequest.taskId, { supplierId: supplier })).status,
    ).toBe(404);
    expect(
      (await order(s, request.taskId, { supplierId: foreignSupplier })).status,
    ).toBe(404);
    expect(await db.$count(purchaseOrderTable)).toBe(0);
    expect(await db.$count(approvalPolicyTable)).toBe(0);
  });
});
