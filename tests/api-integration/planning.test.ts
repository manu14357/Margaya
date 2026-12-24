import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  inventoryItemSettingsTable,
  plannedOrderTable,
  planningActionTable,
  projectMemberTable,
  projectTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  salesOrderLineTable,
  salesOrderTable,
  supplierTable,
  workOrderMaterialTable,
  workOrderTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { loadPlanFacts } from "../../apps/api/src/planning/load";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";
import { floorScene, type Json, type User } from "./helpers/production-floor";

// Planning. A run nets demand against stock and open orders,
// suggests planned orders and worklist lines, and people firm, change,
// dismiss, apply and convert them; who may do what, and what stays hidden.

beforeEach(async () => {
  await resetTestDatabase();
});

const DAY = 24 * 60 * 60 * 1000;
const dayFromNow = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

async function planningScene() {
  // A released work order for 10 brackets, which need steel.
  const s = await floorScene();
  await db.insert(workspaceAppTable).values({
    workspaceId: s.workspaceId,
    appKey: "planning",
    enabled: true,
    enabledBy: s.owner.id,
  });
  const admin = await addWorkspaceMember(s.workspaceId, "admin");
  const member = await addWorkspaceMember(s.workspaceId, "member");
  const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
  const base = `/planning/${s.workspaceId}`;
  const call = async (as: User, method: string, path: string, body?: Json) => {
    const res = await s.request(as, method, `${base}${path}`, body);
    const text = await res.text();
    let json: Json = {};
    try {
      json = text ? (JSON.parse(text) as Json) : {};
    } catch {
      json = { message: text };
    }
    return { status: res.status, json, text };
  };
  const ok = async (as: User, method: string, path: string, body?: Json) => {
    const res = await call(as, method, path, body);
    expect(res.status, res.text).toBeLessThan(300);
    return res.json;
  };
  const run = () => ok(s.owner, "POST", "/runs");
  return { ...s, admin, member, viewer, base, call, ok, run };
}

describe("planning rights and the app switch", () => {
  it("lets everyone read, admins run and apply, and nobody outside in", async () => {
    const s = await planningScene();
    for (const person of [s.viewer, s.member, s.admin, s.owner]) {
      expect((await s.call(person, "GET", "/settings")).status).toBe(200);
      expect((await s.call(person, "GET", "/actions")).status).toBe(200);
      expect((await s.call(person, "GET", "/planned-orders")).status).toBe(200);
    }
    for (const person of [s.viewer, s.member]) {
      expect((await s.call(person, "POST", "/runs")).status).toBe(403);
      expect(
        (await s.call(person, "PATCH", "/settings", { horizonWeeks: 20 }))
          .status,
      ).toBe(403);
      expect(
        (
          await s.call(person, "PUT", `/forecast/${s.itemId}/${s.siteId}`, {
            cells: [{ week: dayFromNow(14), quantity: "5" }],
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await s.call(person, "POST", "/actions/decide", {
            ids: ["x"],
            decision: "dismissed",
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await s.call(person, "POST", "/planned-orders/convert", {
            ids: ["x"],
          })
        ).status,
      ).toBe(403);
    }
    expect((await s.call(s.admin, "POST", "/runs")).status).toBe(200);
    const saved = await s.ok(s.admin, "PATCH", "/settings", {
      horizonWeeks: 20,
      nightlyRun: true,
    });
    expect(saved).toMatchObject({ horizonWeeks: 20, nightlyRun: true });
    expect(
      await s.ok(s.admin, "PATCH", "/settings", { nightlyRun: false }),
    ).toMatchObject({ horizonWeeks: 20, nightlyRun: false });

    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect([403, 404]).toContain(
      (await s.call(stranger, "GET", "/settings")).status,
    );

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "planning"));
    const off = await s.call(s.owner, "GET", "/settings");
    expect(off.status).toBeGreaterThanOrEqual(400);
    expect(
      (await s.call(s.owner, "POST", "/runs")).status,
    ).toBeGreaterThanOrEqual(400);
  });

  it("keeps how one item is planned at one site, beside Inventory's numbers", async () => {
    const s = await planningScene();
    await db.insert(inventoryItemSettingsTable).values({
      workspaceId: s.workspaceId,
      itemId: s.itemId,
      siteId: s.siteId,
      minQuantity: "4",
      leadTimeDays: 9,
    });
    const path = `/items/${s.itemId}/sites/${s.siteId}`;
    const fresh = {
      itemId: s.itemId,
      siteId: s.siteId,
      policy: "lot_for_lot",
      safetyStock: null,
      minOrderQuantity: null,
      orderMultiple: null,
      periodWeeks: null,
      timeFenceDays: null,
      reorderPoint: "4",
      maxQuantity: null,
      reorderQuantity: null,
      leadTimeDays: 9,
    };
    expect(await s.ok(s.viewer, "GET", path)).toEqual(fresh);
    const change = { policy: "reorder_point", safetyStock: "3" };
    for (const person of [s.viewer, s.member]) {
      expect((await s.call(person, "PATCH", path, change)).status).toBe(403);
    }
    for (const body of [
      {},
      { policy: "guess" },
      { safetyStock: "-1" },
      { periodWeeks: 0 },
      // Inventory's own number isn't changed here.
      { reorderPoint: "9" },
    ]) {
      expect((await s.call(s.admin, "PATCH", path, body)).status).toBe(400);
    }
    expect(await s.ok(s.admin, "PATCH", path, change)).toEqual({
      ...fresh,
      ...change,
    });
    // Only what is sent changes, and null takes a value away.
    await s.ok(s.admin, "PATCH", path, { orderMultiple: "5" });
    await s.ok(s.admin, "PATCH", path, { safetyStock: null });
    expect(await s.ok(s.member, "GET", path)).toEqual({
      ...fresh,
      policy: "reorder_point",
      orderMultiple: "5",
    });

    // Another workspace's item or site is not found under either address.
    const { user: stranger, workspace } = await createWorkspaceMember({
      role: "owner",
    });
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "planning",
      enabled: true,
      enabledBy: stranger.id,
    });
    for (const method of ["GET", "PATCH"]) {
      const body = method === "PATCH" ? change : undefined;
      expect([403, 404]).toContain(
        (await s.call(stranger, method, path, body)).status,
      );
      const theirs = `/planning/${workspace.id}/items/${s.itemId}/sites/${s.siteId}`;
      expect((await s.request(stranger, method, theirs, body)).status).toBe(
        404,
      );
      for (const wrong of [
        `/items/nope/sites/${s.siteId}`,
        `/items/${s.itemId}/sites/nope`,
      ]) {
        expect((await s.call(s.admin, method, wrong, body)).status).toBe(404);
      }
    }
  });
});

describe("a planning run", () => {
  it("suggests planned orders that can be firmed, changed, deleted and converted", async () => {
    const s = await planningScene();
    // 25 expected in three weeks: the open order makes 10, 15 are short.
    await s.ok(s.owner, "PUT", `/forecast/${s.itemId}/${s.siteId}`, {
      cells: [{ week: dayFromNow(21), quantity: "25" }],
    });
    const forecast = await s.ok(s.viewer, "GET", "/forecast?weeks=6");
    expect(JSON.stringify(forecast)).toContain("25");

    const run = await s.run();
    expect(run.status, JSON.stringify(run)).toBe("done");
    expect(run.plannedOrders).toBeGreaterThan(0);
    const runs = await s.ok(s.viewer, "GET", "/runs");
    expect(runs).toMatchObject({ running: false, lastRun: { id: run.id } });

    const planned = (await s.ok(s.member, "GET", "/planned-orders"))
      .plannedOrders as Json[];
    const make = planned.find(
      (row) => row.kind === "make" && row.item.id === s.itemId,
    );
    const buy = planned.find(
      (row) => row.kind === "buy" && row.item.id === s.materialId,
    );
    expect(make, JSON.stringify(planned)).toBeDefined();
    expect(buy, JSON.stringify(planned)).toBeDefined();
    expect(Number(make?.quantity)).toBe(15);
    expect(make?.reason?.code).toBe("short");

    // Firm and unfirm.
    let list = (
      await s.ok(s.owner, "PATCH", `/planned-orders/${make?.id}`, {
        firm: true,
      })
    ).plannedOrders as Json[];
    expect(list.find((row) => row.id === make?.id)?.status).toBe("firm");
    list = (
      await s.ok(s.owner, "PATCH", `/planned-orders/${make?.id}`, {
        firm: false,
      })
    ).plannedOrders as Json[];
    expect(list.find((row) => row.id === make?.id)?.status).toBe("planned");
    // A change firms it, and the next run keeps it as it is.
    list = (
      await s.ok(s.owner, "PATCH", `/planned-orders/${make?.id}`, {
        quantity: "16",
      })
    ).plannedOrders as Json[];
    expect(list.find((row) => row.id === make?.id)).toMatchObject({
      status: "firm",
      quantity: "16",
    });
    await s.run();
    const [kept] = await db
      .select()
      .from(plannedOrderTable)
      .where(eq(plannedOrderTable.id, make?.id));
    expect(kept?.status).toBe("firm");
    expect(Number(kept?.quantity)).toBe(16);
    expect(
      (
        await s.call(s.member, "PATCH", `/planned-orders/${make?.id}`, {
          firm: false,
        })
      ).status,
    ).toBe(403);

    // Delete the buy order; the next run suggests it again.
    // "%" and "_" are looked for as they are typed.
    for (const text of ["%25", "_"]) {
      for (const path of ["/planned-orders", "/actions"]) {
        const res = await s.ok(s.owner, "GET", `${path}?q=${text}`);
        expect(res.plannedOrders ?? res.actions, path).toEqual([]);
      }
    }
    const afterRun = (await s.ok(s.owner, "GET", "/planned-orders?kind=buy"))
      .plannedOrders as Json[];
    const buyNow = afterRun.find((row) => row.item.id === s.materialId);
    await s.ok(s.owner, "DELETE", `/planned-orders/${buyNow?.id}`);
    const [gone] = await db
      .select()
      .from(plannedOrderTable)
      .where(eq(plannedOrderTable.id, buyNow?.id));
    expect(gone).toBeUndefined();

    // Convert the firm make order into a real work order, once.
    const converted = await s.ok(s.owner, "POST", "/planned-orders/convert", {
      ids: [make?.id],
    });
    expect(converted.results[0], JSON.stringify(converted)).toMatchObject({
      outcome: "converted",
      order: { type: "work_order" },
    });
    const [order] = await db
      .select()
      .from(workOrderTable)
      .where(eq(workOrderTable.id, converted.results[0].order.id));
    expect(Number(order?.quantity)).toBe(16);
    expect(
      (await s.call(s.owner, "DELETE", `/planned-orders/${make?.id}`)).status,
    ).toBe(409);
    const again = await s.ok(s.owner, "POST", "/planned-orders/convert", {
      ids: [make?.id],
    });
    expect(again.results[0].outcome).not.toBe("converted");
  });

  it("lists worklist lines that can be dismissed, reopened and applied", async () => {
    const s = await planningScene();
    await s.ok(s.owner, "PUT", `/forecast/${s.itemId}/${s.siteId}`, {
      cells: [{ week: dayFromNow(21), quantity: "25" }],
    });
    await s.run();
    const open = await s.ok(s.viewer, "GET", "/actions");
    expect(open.counts.open).toBeGreaterThan(0);
    const line = (open.actions as Json[]).find((row) => row.kind === "make");
    expect(line, JSON.stringify(open.actions)).toBeDefined();
    expect(line?.reason?.code).toBe("short");

    expect(
      await s.ok(s.admin, "POST", "/actions/decide", {
        ids: [line?.id],
        decision: "dismissed",
      }),
    ).toEqual({ changed: 1 });
    const dismissed = await s.ok(s.viewer, "GET", "/actions?status=dismissed");
    expect((dismissed.actions as Json[]).map((row) => row.id)).toContain(
      line?.id,
    );
    expect(
      await s.ok(s.admin, "POST", "/actions/decide", {
        ids: [line?.id],
        decision: "reopened",
      }),
    ).toEqual({ changed: 1 });

    const applied = await s.ok(s.admin, "POST", "/actions/apply", {
      ids: [line?.id],
    });
    expect(applied.results[0], JSON.stringify(applied)).toMatchObject({
      outcome: "applied",
      order: { type: "work_order" },
    });
    const after = await s.ok(s.viewer, "GET", "/actions?status=applied");
    expect((after.actions as Json[]).map((row) => row.id)).toContain(line?.id);
  });

  it("refuses a second run while one holds the lock, and keeps one result", async () => {
    const s = await planningScene();
    const results = await Promise.all([
      s.call(s.owner, "POST", "/runs"),
      s.call(s.admin, "POST", "/runs"),
    ]);
    const statuses = results.map((one) => one.status).sort();
    expect(statuses[0]).toBe(200);
    expect([200, 409]).toContain(statuses[1]);
    const runs = await s.ok(s.owner, "GET", "/runs");
    expect(runs.running).toBe(false);
  });

  it("keeps work orders of a hidden project out of a member's worklist", async () => {
    const s = await planningScene();
    // Nothing needs the open order: the run suggests cancelling it.
    await s.run();
    const forOwner = (await s.ok(s.owner, "GET", "/actions")).actions as Json[];
    const cancel = forOwner.find(
      (row) =>
        row.target?.type === "work_order" && row.target.id === s.first.id,
    );
    expect(cancel, JSON.stringify(forOwner)).toBeDefined();
    expect(cancel?.kind).toBe("cancel");

    const memberSees = (await s.ok(s.member, "GET", "/actions"))
      .actions as Json[];
    expect(memberSees.some((row) => row.target?.id === s.first.id)).toBe(true);

    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    const hidden = (await s.ok(s.member, "GET", "/actions")).actions as Json[];
    expect(hidden.some((row) => row.target?.id === s.first.id)).toBe(false);
    expect(JSON.stringify(hidden)).not.toContain(s.first.number);
    // Nor is it named as the reason of the steel it needs.
    const steel = async (as: User) =>
      ((await s.ok(as, "GET", "/planned-orders")).plannedOrders as Json[]).find(
        (row) => row.item.id === s.materialId,
      );
    expect((await steel(s.owner))?.reason.params.source).toBe(s.first.number);
    expect((await steel(s.member))?.reason.params).toMatchObject({
      source: "",
      sourceId: null,
    });
    // Owners see every project.
    const stillOwner = (await s.ok(s.owner, "GET", "/actions"))
      .actions as Json[];
    expect(stillOwner.some((row) => row.target?.id === s.first.id)).toBe(true);
  });
});

describe("planning around a restricted project", () => {
  /** A planner with every right in the workspace, but no place in the project. */
  async function restrictedScene() {
    const s = await planningScene();
    await db
      .insert(workspaceAppTable)
      .values(
        ["purchasing", "inventory"].map((appKey) => ({
          workspaceId: s.workspaceId,
          appKey,
          enabled: true,
          enabledBy: s.owner.id,
        })),
      )
      .onConflictDoNothing();
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "planner",
      permission: JSON.stringify({
        workspace: ["read"],
        project: ["read"],
        task: ["create", "read", "update"],
        item: ["read"],
        stock: ["read", "move", "adjust"],
        work_order: ["create", "read", "update"],
        purchase_order: ["create", "read", "update"],
        planning: ["read", "update", "run", "apply"],
      }),
    });
    const planner = await addWorkspaceMember(s.workspaceId, "planner");
    const [supplier] = await db
      .insert(supplierTable)
      .values({
        workspaceId: s.workspaceId,
        number: "SU-M1",
        name: "M Steel",
        currency: "USD",
        status: "active",
      })
      .returning();
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    const joinAs = async (role: string) => {
      await db
        .insert(projectMemberTable)
        .values({ projectId: s.project.id, userId: planner.id, role })
        .onConflictDoUpdate({
          target: [projectMemberTable.projectId, projectMemberTable.userId],
          set: { role },
        });
    };
    const workOrders = async () =>
      (await db.select({ id: workOrderTable.id }).from(workOrderTable)).length;
    return {
      ...s,
      planner,
      supplierId: supplier?.id ?? "",
      joinAs,
      workOrders,
    };
  }

  it("makes no work order in a project where the planner may not", async () => {
    const s = await restrictedScene();
    await s.ok(s.owner, "PUT", `/forecast/${s.itemId}/${s.siteId}`, {
      cells: [{ week: dayFromNow(21), quantity: "25" }],
    });
    await s.run();
    const planned = (await s.ok(s.owner, "GET", "/planned-orders"))
      .plannedOrders as Json[];
    const make = planned.find((row) => row.kind === "make");
    const buy = planned.find((row) => row.item.id === s.materialId);
    expect(make && buy, JSON.stringify(planned)).toBeTruthy();
    await s.ok(s.owner, "PATCH", `/planned-orders/${buy?.id}`, {
      supplierId: s.supplierId,
    });
    const before = await s.workOrders();

    // Hidden: the made row says why, the bought row still goes through.
    const hidden = (
      await s.ok(s.planner, "POST", "/planned-orders/convert", {
        ids: [make?.id, buy?.id],
      })
    ).results as Json[];
    expect(hidden[0]).toMatchObject({
      id: make?.id,
      outcome: "skipped",
      order: null,
      message: "New work orders go to a project you can't see",
    });
    expect(hidden[1], JSON.stringify(hidden)).toMatchObject({
      id: buy?.id,
      outcome: "converted",
      order: { type: "purchase_order" },
    });

    // A viewer in the project: the same through the worklist.
    await s.joinAs("viewer");
    const line = (
      (await s.ok(s.planner, "GET", "/actions?kind=make")).actions as Json[]
    )[0];
    const viewer = (
      await s.ok(s.planner, "POST", "/actions/apply", { ids: [line?.id] })
    ).results as Json[];
    expect(viewer[0]).toMatchObject({
      id: line?.id,
      outcome: "skipped",
      order: null,
      message:
        "Your role can't create work orders in the project new orders go to",
    });
    expect(await s.workOrders()).toBe(before);

    await s.joinAs("member");
    const member = (
      await s.ok(s.planner, "POST", "/actions/apply", { ids: [line?.id] })
    ).results as Json[];
    expect(member[0], JSON.stringify(member)).toMatchObject({
      outcome: "applied",
      order: { type: "work_order" },
    });
    expect(await s.workOrders()).toBe(before + 1);
  });

  it("moves and dismisses no work order in a project where the planner may not", async () => {
    const s = await restrictedScene();
    const due = dayFromNow(40);
    const dueOf = async () =>
      (
        await db
          .select({ due: workOrderTable.dueDate })
          .from(workOrderTable)
          .where(eq(workOrderTable.id, s.first.id))
      )[0]?.due;
    const original = await dueOf();
    const [line] = await db
      .insert(planningActionTable)
      .values({
        workspaceId: s.workspaceId,
        itemId: s.itemId,
        siteId: s.siteId,
        kind: "defer",
        key: "test-defer",
        workOrderId: s.first.id,
        quantity: "10",
        suggestedDate: due,
        reason: { code: "early", params: {} } as never,
      })
      .returning();
    const apply = async () =>
      (
        (await s.ok(s.planner, "POST", "/actions/apply", { ids: [line?.id] }))
          .results as Json[]
      )[0];

    expect(await apply()).toMatchObject({
      outcome: "skipped",
      message: "Suggestion not found",
    });
    expect(
      await s.ok(s.planner, "POST", "/actions/decide", {
        ids: [line?.id],
        decision: "dismissed",
      }),
    ).toEqual({ changed: 0 });
    expect(await s.ok(s.planner, "GET", "/actions")).toMatchObject({
      actions: [],
      counts: { open: 0 },
    });

    await s.joinAs("viewer");
    expect(await apply()).toMatchObject({
      outcome: "skipped",
      message: "Your role can't change work orders in this project",
    });
    expect(await dueOf()).toBe(original);

    await s.joinAs("member");
    const moved = await apply();
    expect(moved, JSON.stringify(moved)).toMatchObject({ outcome: "applied" });
    expect(await dueOf()).toBe(due);
  });

  it("names no purchase order of a hidden project, and keeps its quantity", async () => {
    const s = await restrictedScene();
    const [order] = await db
      .insert(purchaseOrderTable)
      .values({
        workspaceId: s.workspaceId,
        number: "PO-SECRET",
        supplierId: s.supplierId,
        currency: "USD",
        status: "released",
        shipToSiteId: s.siteId,
        requiredDate: dayFromNow(1),
        projectId: s.project.id,
      })
      .returning();
    const [line] = await db
      .insert(purchaseOrderLineTable)
      .values({
        workspaceId: s.workspaceId,
        orderId: order?.id ?? "",
        kind: "item",
        itemId: s.materialId,
        quantity: "500",
      })
      .returning();
    await db.insert(planningActionTable).values({
      workspaceId: s.workspaceId,
      itemId: s.materialId,
      siteId: s.siteId,
      kind: "cancel",
      key: "test-cancel",
      purchaseOrderLineId: line?.id,
      quantity: "500",
      reason: { code: "not_needed", params: { order: "PO-SECRET" } } as never,
    });
    const [planned] = await db
      .insert(plannedOrderTable)
      .values({
        workspaceId: s.workspaceId,
        itemId: s.materialId,
        siteId: s.siteId,
        kind: "buy",
        status: "converted",
        quantity: "500",
        dueDate: dayFromNow(1),
        releaseDate: dayFromNow(0),
        purchaseOrderLineId: line?.id,
      })
      .returning();

    const reads = async (as: User) => {
      const weeks = (await s.ok(as, "GET", "/grid?kind=buy")).rows as Json[];
      const row = weeks.find((one) => one.item.id === s.materialId);
      const cells = [];
      for (const cell of (row?.cells ?? []).slice(0, 2)) {
        cells.push(
          await s.ok(
            as,
            "GET",
            `/grid/cell?itemId=${s.materialId}&siteId=${s.siteId}&week=${cell.week}`,
          ),
        );
      }
      return {
        row,
        supply: cells.flatMap((cell) => cell.supply as Json[]),
        actions: await s.ok(as, "GET", "/actions"),
        planned: (
          (await s.ok(as, "GET", "/planned-orders?status=converted"))
            .plannedOrders as Json[]
        ).find((one) => one.id === planned?.id),
      };
    };
    const owner = await reads(s.owner);
    expect(owner.supply, JSON.stringify(owner)).toContainEqual(
      expect.objectContaining({
        type: "purchase_order_line",
        label: "PO-SECRET",
        quantity: "500",
      }),
    );
    expect(JSON.stringify(owner.actions)).toContain("PO-SECRET");
    expect(owner.planned?.order).toMatchObject({ number: "PO-SECRET" });

    const planner = await reads(s.planner);
    expect(JSON.stringify(planner)).not.toContain("PO-SECRET");
    expect(JSON.stringify(planner)).not.toContain(order?.id);
    expect(JSON.stringify(planner)).not.toContain(line?.id);
    expect(planner.supply).toContainEqual(
      expect.objectContaining({
        type: "purchase_order_line",
        id: null,
        label: "",
        quantity: "500",
      }),
    );
    expect(planner.row?.cells).toEqual(owner.row?.cells);
    expect(planner.actions).toMatchObject({ actions: [], counts: { open: 0 } });
    expect(planner.planned).toMatchObject({ order: null, quantity: "500" });

    // In the project, they see it.
    await s.joinAs("member");
    expect(JSON.stringify((await reads(s.planner)).supply)).toContain(
      "PO-SECRET",
    );
  });

  it("gives no kanban card that starts work orders where the writer may not", async () => {
    const s = await restrictedScene();
    const create = () =>
      s.request(s.planner, "POST", `/inventory/${s.workspaceId}/kanban`, {
        itemId: s.itemId,
        siteId: s.siteId,
        quantity: "5",
        action: "make",
      });
    expect((await create()).status).toBe(403);
    await s.joinAs("viewer");
    expect((await create()).status).toBe(403);
    await s.joinAs("member");
    const made = await create();
    expect(made.status, await made.text()).toBe(200);
  });
});

describe("the numbers a plan starts from", () => {
  const facts = async (workspaceId: string) =>
    (await loadPlanFacts(db, workspaceId)).facts;
  const addSupplier = async (workspaceId: string) => {
    const [row] = await db
      .insert(supplierTable)
      .values({
        workspaceId,
        number: "SU-M2",
        name: "M Metals",
        currency: "USD",
        status: "active",
      })
      .returning();
    return row?.id ?? "";
  };
  const purchase = async (
    s: { workspaceId: string; siteId: string; materialId: string },
    values: {
      quantity: string;
      requiredDate: string;
      shipToSiteId?: string | null;
      dropShipSalesOrderLineId?: string;
    },
  ) => {
    const [order] = await db
      .insert(purchaseOrderTable)
      .values({
        workspaceId: s.workspaceId,
        number: "PO-M1",
        supplierId: await addSupplier(s.workspaceId),
        currency: "USD",
        status: "released",
        shipToSiteId:
          values.shipToSiteId === undefined ? s.siteId : values.shipToSiteId,
        requiredDate: values.requiredDate,
      })
      .returning();
    const [line] = await db
      .insert(purchaseOrderLineTable)
      .values({
        workspaceId: s.workspaceId,
        orderId: order?.id ?? "",
        kind: "item",
        itemId: s.materialId,
        quantity: values.quantity,
        dropShipSalesOrderLineId: values.dropShipSalesOrderLineId ?? null,
      })
      .returning();
    return line?.id ?? "";
  };

  it("adds expected loss the way work orders do", async () => {
    const s = await planningScene();
    await s.ok(s.owner, "PUT", `/forecast/${s.itemId}/${s.siteId}`, {
      cells: [{ week: dayFromNow(21), quantity: "25" }],
    });
    await s.run();
    const planned = (await s.ok(s.owner, "GET", "/planned-orders"))
      .plannedOrders as Json[];
    const make = planned.find((row) => row.kind === "make");
    expect(Number(make?.quantity)).toBe(15);
    // 2 steel each with 10% loss: 10 open brackets take 23, 15 more take 34.
    const steel = planned
      .filter((row) => row.item.id === s.materialId)
      .reduce((sum, row) => sum + Number(row.quantity), 0);
    expect(steel).toBe(23 + 34);
    const made = await s.ok(s.owner, "POST", "/planned-orders/convert", {
      ids: [make?.id],
    });
    const [material] = await db
      .select()
      .from(workOrderMaterialTable)
      .where(
        eq(workOrderMaterialTable.workOrderId, made.results[0].order?.id ?? ""),
      );
    expect(Number(material?.requiredQuantity)).toBe(34);
  });

  it("works out a suggestion again once its date has gone by", async () => {
    const s = await planningScene();
    const today = dayFromNow(0);
    const suggest = async (planKey: string, days: number) => {
      const [row] = await db
        .insert(plannedOrderTable)
        .values({
          workspaceId: s.workspaceId,
          itemId: s.materialId,
          siteId: s.siteId,
          kind: "buy",
          status: "planned",
          planKey,
          quantity: "3",
          dueDate: dayFromNow(days),
          releaseDate: dayFromNow(days - 7),
        })
        .returning();
      return row?.id ?? "";
    };
    const keptIds = async () =>
      (await facts(s.workspaceId)).kept.map((row) => row.id);

    const old = await suggest("old", -3);
    expect(await keptIds()).toEqual([]);
    await s.run();
    const after = await db
      .select()
      .from(plannedOrderTable)
      .where(eq(plannedOrderTable.workspaceId, s.workspaceId));
    expect(after.map((row) => row.id)).not.toContain(old);
    expect(after.length).toBeGreaterThan(0);
    for (const row of after) expect(row.dueDate >= today).toBe(true);

    // A fence of 10 days keeps what is due inside it, never what is past.
    await s.ok(s.owner, "PATCH", "/settings", { timeFenceDays: 10 });
    await db.delete(plannedOrderTable);
    await suggest("past", -3);
    const inside = await suggest("inside", 5);
    await suggest("outside", 20);
    expect(await keptIds()).toEqual([inside]);
  });

  it("keeps a dismissed cancel dismissed on the next run", async () => {
    const s = await planningScene();
    await s.run();
    const cancel = (
      (await s.ok(s.owner, "GET", "/actions?kind=cancel")).actions as Json[]
    ).find((row) => row.target?.id === s.first.id);
    expect(cancel).toMatchObject({ suggestedDate: null });
    await s.ok(s.owner, "POST", "/actions/decide", {
      ids: [cancel?.id],
      decision: "dismissed",
    });
    const statusNow = async () => {
      const [row] = await db
        .select({ status: planningActionTable.status })
        .from(planningActionTable)
        .where(eq(planningActionTable.id, cancel?.id));
      return row?.status;
    };
    await s.run();
    expect(await statusNow()).toBe("dismissed");
    // Another quantity is another suggestion: it comes back.
    await db
      .update(workOrderTable)
      .set({ quantity: "12" })
      .where(eq(workOrderTable.id, s.first.id));
    await s.run();
    expect(await statusNow()).toBe("open");
  });

  it("counts loss within the allowance, and finished pieces not yet received", async () => {
    const s = await planningScene();
    const supply = async (
      values: Partial<typeof workOrderTable.$inferInsert>,
    ) => {
      await db
        .update(workOrderTable)
        .set(values)
        .where(eq(workOrderTable.id, s.first.id));
      const now = await facts(s.workspaceId);
      return {
        row: now.supply.find((one) => one.source.id === s.first.id),
        steel: now.demand.filter((one) => one.itemId === s.materialId).length,
      };
    };
    // 12 started for 10: one or two lost still leave 10, three leave 9.
    const started = { status: "in_progress" as const, scrapAllowance: "2" };
    expect(
      (await supply({ ...started, scrappedQuantity: "1" })).row?.quantity,
    ).toBe(10);
    expect((await supply({ scrappedQuantity: "3" })).row?.quantity).toBe(9);
    expect(
      (await supply({ completedQuantity: "5", receivedQuantity: "4" })).row
        ?.quantity,
    ).toBe(5);

    // Completed with 9 good ones and 4 in stock: 5 wait to be received.
    const done = await supply({
      status: "completed",
      completedQuantity: "9",
      dueDate: dayFromNow(20),
    });
    expect(done.row).toMatchObject({
      quantity: 5,
      day: dayFromNow(0),
      movable: false,
      cancellable: false,
    });
    expect(done.steel).toBe(0);
    expect((await supply({ receivedQuantity: "9" })).row).toBeUndefined();
  });

  it("counts drafts written by hand as supply, marked as drafts", async () => {
    const s = await planningScene();
    await db
      .update(workOrderTable)
      .set({ status: "draft", dueDate: dayFromNow(10) })
      .where(eq(workOrderTable.id, s.first.id));
    const lineId = await purchase(s, {
      quantity: "7",
      requiredDate: dayFromNow(12),
    });
    const [line] = await db
      .select({ orderId: purchaseOrderLineTable.orderId })
      .from(purchaseOrderLineTable)
      .where(eq(purchaseOrderLineTable.id, lineId));
    await db
      .update(purchaseOrderTable)
      .set({ status: "draft" })
      .where(eq(purchaseOrderTable.id, line?.orderId ?? ""));
    const now = await facts(s.workspaceId);
    expect(
      now.supply.find((one) => one.source.id === s.first.id),
    ).toMatchObject({ quantity: 10, source: { draft: true } });
    expect(now.supply.find((one) => one.source.id === lineId)).toMatchObject({
      quantity: 7,
      source: { type: "purchase_order_line", draft: true },
    });
    // A cancelled draft is no supply.
    await db
      .update(workOrderTable)
      .set({ status: "cancelled" })
      .where(eq(workOrderTable.id, s.first.id));
    expect(
      (await facts(s.workspaceId)).supply.find(
        (one) => one.source.id === s.first.id,
      ),
    ).toBeUndefined();
  });

  it("promises the day the purchase order arrives, not that week's Monday", async () => {
    const s = await planningScene();
    // Any day but a Monday.
    const days = new Date(Date.now() + 9 * DAY).getUTCDay() === 1 ? 10 : 9;
    await purchase(s, { quantity: "500", requiredDate: dayFromNow(days) });
    const check = await s.ok(
      s.viewer,
      "GET",
      `/delivery?itemId=${s.materialId}&siteId=${s.siteId}&quantity=100&date=${dayFromNow(days - 1)}`,
    );
    expect(check).toMatchObject({
      source: "stock",
      date: dayFromNow(days),
      suggestedLeadDays: days,
      fits: false,
    });
  });

  it("leaves drop shipments out of supply and out of demand", async () => {
    const s = await planningScene();
    await db
      .insert(workspaceAppTable)
      .values(
        ["sales", "purchasing"].map((appKey) => ({
          workspaceId: s.workspaceId,
          appKey,
          enabled: true,
          enabledBy: s.owner.id,
        })),
      )
      .onConflictDoNothing();
    const [customer] = await db
      .insert(customerTable)
      .values({
        workspaceId: s.workspaceId,
        number: "CU-M1",
        name: "M Customer",
        currency: "USD",
      })
      .returning();
    const [order] = await db
      .insert(salesOrderTable)
      .values({
        workspaceId: s.workspaceId,
        number: "SO-M1",
        customerId: customer?.id ?? "",
        currency: "USD",
        status: "open",
        siteId: s.siteId,
        promisedDate: dayFromNow(5),
      })
      .returning();
    const [line] = await db
      .insert(salesOrderLineTable)
      .values({
        workspaceId: s.workspaceId,
        orderId: order?.id ?? "",
        itemId: s.materialId,
        description: "Steel",
        quantity: "30",
        unitPrice: "1",
      })
      .returning();
    const now = async () => {
      const { demand, supply } = await facts(s.workspaceId);
      const outbound = await s.ok(s.owner, "GET", "/outbound?days=30");
      return {
        sold: demand
          .filter((row) => row.source.type === "sales_order")
          .map((row) => row.quantity),
        bought: supply.filter((row) => row.itemId === s.materialId).length,
        outbound: (outbound.lines as Json[]).map((row) => row.quantity),
      };
    };
    expect(await now()).toEqual({ sold: [30], bought: 0, outbound: ["30"] });
    const dropLine = await purchase(s, {
      quantity: "20",
      requiredDate: dayFromNow(4),
      shipToSiteId: null,
      dropShipSalesOrderLineId: line?.id,
    });
    expect(await now()).toEqual({ sold: [10], bought: 0, outbound: ["10"] });
    await db
      .update(purchaseOrderLineTable)
      .set({ quantity: "30" })
      .where(eq(purchaseOrderLineTable.id, dropLine));
    expect(await now()).toEqual({ sold: [], bought: 0, outbound: [] });
  });

  it("refuses 1,000 in an import instead of reading it as 1", async () => {
    const s = await planningScene();
    const day = dayFromNow(14);
    const load = (quantity: string) =>
      s.ok(s.owner, "POST", "/forecast/import", {
        csv: `item,week,quantity\nBRACKET,${day},"${quantity}"\n`,
      });
    expect(await load("1,000")).toEqual({
      imported: 0,
      problems: [{ line: 2, code: "quantity_invalid", value: "1,000" }],
    });
    expect(await load("1000")).toEqual({ imported: 1, problems: [] });
    expect(JSON.stringify(await s.ok(s.owner, "GET", "/forecast"))).toContain(
      "1000",
    );
  });
});

describe("item build and delivery check", () => {
  it("answers what can be built and when it could leave", async () => {
    const s = await planningScene();
    const build = await s.ok(
      s.viewer,
      "GET",
      `/items/${s.itemId}/build?siteId=${s.siteId}&quantity=5&due=${dayFromNow(30)}`,
    );
    expect(build.buildable, JSON.stringify(build)).toBe("0");
    expect(build.parts[0]).toMatchObject({
      item: { id: s.materialId },
      limiting: true,
    });
    expect(
      build.make.map((step: Json) => step.item?.id ?? step.itemId),
    ).toContain(s.itemId);
    const check = await s.ok(
      s.viewer,
      "GET",
      `/delivery?itemId=${s.itemId}&siteId=${s.siteId}&quantity=5&date=${dayFromNow(60)}`,
    );
    expect(["stock", "lead_time", "capacity", "unknown"]).toContain(
      check.source,
    );
    expect(Array.isArray(check.weeks)).toBe(true);
  });
});

describe("kanban make and buy cards", () => {
  async function cardScene() {
    const s = await planningScene();
    for (const appKey of ["inventory", "purchasing"]) {
      await db
        .insert(workspaceAppTable)
        .values({
          workspaceId: s.workspaceId,
          appKey,
          enabled: true,
          enabledBy: s.owner.id,
        })
        .onConflictDoNothing();
    }
    // Someone who keeps the stock and orders nothing.
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "stocker",
      permission: JSON.stringify({
        workspace: ["read"],
        item: ["read"],
        stock: ["read", "move", "adjust"],
      }),
    });
    const stocker = await addWorkspaceMember(s.workspaceId, "stocker");
    const [supplier] = await db
      .insert(supplierTable)
      .values({
        workspaceId: s.workspaceId,
        number: "SU-M1",
        name: "M Steel",
        currency: "USD",
        status: "active",
      })
      .returning();
    const inventory = (as: User, method: string, path: string, body?: Json) =>
      s.request(as, method, `/inventory/${s.workspaceId}${path}`, body);
    const json = async (res: Response) => {
      const text = await res.text();
      // Refusals are a plain message.
      const body = res.ok && text ? (JSON.parse(text) as Json) : {};
      return { status: res.status, text, body };
    };
    return { ...s, stocker, supplierId: supplier?.id ?? "", inventory, json };
  }

  it("start one work order per refill, for who may create work orders", async () => {
    const s = await cardScene();
    const make = {
      itemId: s.itemId,
      siteId: s.siteId,
      quantity: "5",
      action: "make",
    };
    expect((await s.inventory(s.stocker, "POST", "/kanban", make)).status).toBe(
      403,
    );
    const notMade = await s.json(
      await s.inventory(s.owner, "POST", "/kanban", {
        ...make,
        itemId: s.materialId,
      }),
    );
    expect(notMade.status, notMade.text).toBe(400);

    const created = await s.json(
      await s.inventory(s.owner, "POST", "/kanban", make),
    );
    expect(created.status, created.text).toBe(200);
    expect(created.body).toMatchObject({ action: "make", supplier: null });
    const card = created.body.id as string;

    const scan = () => s.inventory(s.owner, "POST", `/kanban/${card}/scan`, {});
    const first = await s.json(await scan());
    expect(first.status, first.text).toBe(200);
    expect(first.body).toMatchObject({
      created: true,
      refill: { type: "work_order" },
    });
    const again = await s.json(await scan());
    expect(again.body).toMatchObject({
      created: false,
      refill: { type: "work_order", id: first.body.refill.id },
    });
    const [order] = await db
      .select()
      .from(workOrderTable)
      .where(eq(workOrderTable.id, first.body.refill.id));
    expect(order).toMatchObject({
      status: "draft",
      reference: expect.any(String),
    });
    expect(Number(order?.quantity)).toBe(5);
    expect(order?.reference).toBe(created.body.number);

    // Hidden project: the card shows only that an order is under way.
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    const hidden = await s.json(
      await s.inventory(s.member, "GET", `/kanban/${card}`),
    );
    expect(hidden.body.openRefill).toMatchObject({
      type: "work_order",
      id: "",
      label: "",
      state: "hidden",
    });

    // Cancelled: the next scan starts a new one.
    await db
      .update(workOrderTable)
      .set({ status: "cancelled" })
      .where(eq(workOrderTable.id, first.body.refill.id));
    const next = await s.json(await scan());
    expect(next.body.created).toBe(true);
    expect(next.body.refill.id).not.toBe(first.body.refill.id);

    // And back to a task card.
    const back = await s.json(
      await s.inventory(s.owner, "PATCH", `/kanban/${card}`, {
        action: "task",
        projectId: s.project.id,
      }),
    );
    expect(back.status, back.text).toBe(200);
    expect(back.body.action).toBe("task");
  });

  it("order from the card's supplier, one purchase order per refill", async () => {
    const s = await cardScene();
    const buy = {
      itemId: s.materialId,
      siteId: s.siteId,
      quantity: "40",
      action: "purchase",
    };
    const noSupplier = await s.json(
      await s.inventory(s.owner, "POST", "/kanban", buy),
    );
    expect(noSupplier.status, noSupplier.text).toBe(400);
    expect(
      (
        await s.inventory(s.stocker, "POST", "/kanban", {
          ...buy,
          supplierId: s.supplierId,
        })
      ).status,
    ).toBe(403);
    const created = await s.json(
      await s.inventory(s.owner, "POST", "/kanban", {
        ...buy,
        supplierId: s.supplierId,
      }),
    );
    expect(created.status, created.text).toBe(200);
    expect(created.body.supplier).toMatchObject({
      id: s.supplierId,
      name: "M Steel",
    });
    const scanned = await s.json(
      await s.inventory(s.owner, "POST", `/kanban/${created.body.id}/scan`, {}),
    );
    expect(scanned.status, scanned.text).toBe(200);
    expect(scanned.body).toMatchObject({
      created: true,
      refill: { type: "purchase_order" },
    });
    const [order] = await db
      .select()
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, scanned.body.refill.id));
    expect(order).toMatchObject({ status: "draft", supplierId: s.supplierId });
    const lines = await db
      .select()
      .from(purchaseOrderLineTable)
      .where(eq(purchaseOrderLineTable.orderId, scanned.body.refill.id));
    expect(lines.map((line) => Number(line.quantity))).toEqual([40]);
    const open = await s.json(
      await s.inventory(s.owner, "GET", "/kanban?view=open"),
    );
    expect((open.body.cards as Json[]).map((one) => one.id)).toContain(
      created.body.id,
    );

    // Turning Purchasing off stops new supplier cards.
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "purchasing"));
    expect(
      (
        await s.inventory(s.owner, "POST", "/kanban", {
          ...buy,
          supplierId: s.supplierId,
        })
      ).status,
    ).toBe(400);
  });
});
