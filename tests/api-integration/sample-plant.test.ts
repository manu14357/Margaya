import { and, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { defaultRolePayloads } from "../../apps/api/node_modules/@margaya/permissions";
import db, { schema } from "../../apps/api/src/database";
import {
  costLayerTable,
  customerTable,
  inventoryBalanceTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  inventoryLocationTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  machineSourceTable,
  memberProfileTable,
  moduleSampleRecordTable,
  registerItemTable,
  salesOrderTable,
  salesQuoteTable,
  scheduleRunTable,
  serviceJobTable,
  serviceSettingsTable,
  serviceUnitTable,
  shiftTable,
  siteTable,
  skillTable,
  supplierItemTable,
  supplierTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
  workspaceAppTable,
  workspaceHolidayTable,
} from "../../apps/api/src/database/schema";
import { saveFinanceSettings } from "../../apps/api/src/finance/settings";
import { createApp } from "../../apps/api/src/index";
import { auditRows } from "./helpers/audit-log";
import { mockAuthenticatedSession } from "./helpers/auth";
import { ensureTestDatabaseMigrated } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The sample plant (module-help/sample-plant.ts): one small factory across
// the modules that are on, loaded and removed from the workspace's intro
// card; plus the setup checklists of Sales, Service, People and Scheduling.

type User = typeof schema.userTable.$inferSelect;
type State = {
  loaded: boolean;
  loadedAt: string | null;
  recordCount: number;
  workOrderId: string | null;
  itemId: string | null;
};
type Removed = { removed: number; kept: number; state: State };
type Setup = { steps: { key: string; done: boolean }[] };

const ALL_APPS = [
  "items",
  "inventory",
  "purchasing",
  "production",
  "sales",
  "service",
  "maintenance",
  "scheduling",
  "people",
];

// Every scene is its own workspace and every count is scoped to it, so the
// file skips the slow full-database truncate between tests.
beforeAll(async () => {
  await ensureTestDatabaseMigrated();
});

async function ok<T>(response: Response): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as T;
}

async function scene(apps: string[] = ALL_APPS) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  for (const appKey of apps) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey,
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const { app } = createApp();
  const ws = workspace.id;
  const call = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  return {
    owner,
    admin,
    member,
    workspace,
    project,
    call,
    state: (as: User, id = ws) =>
      call(as, "GET", `/workspace/${id}/sample-plant`),
    load: (as: User, id = ws) =>
      call(as, "POST", `/workspace/${id}/sample-plant`, { locale: "en-US" }),
    remove: (as: User, id = ws) =>
      call(as, "DELETE", `/workspace/${id}/sample-plant`),
    setup: (as: User, appKey: string) =>
      call(as, "GET", `/workspace/${ws}/apps/${appKey}/setup`),
  };
}

async function countOf(
  // biome-ignore lint/suspicious/noExplicitAny: any table with workspace_id
  table: any,
  workspaceId: string,
) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(table)
    .where(eq(table.workspaceId, workspaceId));
  return row?.n ?? 0;
}

/** Every kind of record the plant makes, counted in the workspace. */
async function plantCounts(workspaceId: string) {
  const entries = {
    items: itemTable,
    methods: itemMethodTable,
    bomLines: itemMethodLineTable,
    operations: itemMethodOperationTable,
    workCenters: workCenterTable,
    sites: siteTable,
    bins: inventoryLocationTable,
    register: registerItemTable,
    documents: inventoryDocumentTable,
    ledger: inventoryLedgerTable,
    balances: inventoryBalanceTable,
    customers: customerTable,
    suppliers: supplierTable,
    supplierItems: supplierItemTable,
    workOrders: workOrderTable,
    machines: machineSourceTable,
    tracked: moduleSampleRecordTable,
  } as const;
  const out: Record<string, number> = {};
  for (const [key, table] of Object.entries(entries)) {
    out[key] = await countOf(table, workspaceId);
  }
  return out as Record<keyof typeof entries, number>;
}

/** An admin role row like the built-in one, minus some actions. */
async function adminWithout(
  workspaceId: string,
  drop: Record<string, string[]>,
) {
  const statements: Record<string, string[]> = {};
  for (const [resource, actions] of Object.entries(
    defaultRolePayloads.admin as Record<string, string[]>,
  )) {
    statements[resource] = actions.filter(
      (action) => !drop[resource]?.includes(action),
    );
  }
  await db.insert(schema.workspaceRoleTable).values({
    workspaceId,
    role: "admin",
    permission: JSON.stringify(statements),
  });
}

describe("sample plant", () => {
  it("loads once across every app that is on, then removes all of it", async () => {
    const s = await scene();
    const ws = s.workspace.id;
    expect(await ok<State>(await s.state(s.owner))).toEqual({
      loaded: false,
      loadedAt: null,
      recordCount: 0,
      workOrderId: null,
      itemId: null,
    });

    const loaded = await ok<State>(await s.load(s.admin));
    expect(Object.keys(loaded).sort()).toEqual([
      "itemId",
      "loaded",
      "loadedAt",
      "recordCount",
      "workOrderId",
    ]);
    expect(loaded.loaded).toBe(true);
    expect(loaded.loadedAt).toBeTruthy();
    // site, 2 work centers, 3 parts, product, bin, opening stock, supplier,
    // customer, project, work order, machine.
    expect(loaded.recordCount).toBe(14);
    expect(loaded.workOrderId).toBeTruthy();
    expect(loaded.itemId).toBeTruthy();
    expect(await ok<State>(await s.state(s.owner))).toEqual(loaded);

    const counts = await plantCounts(ws);
    expect(counts).toMatchObject({
      items: 4,
      methods: 1,
      bomLines: 3,
      operations: 2,
      workCenters: 2,
      sites: 1,
      bins: 1,
      documents: 1,
      ledger: 3,
      customers: 1,
      suppliers: 1,
      supplierItems: 3,
      workOrders: 1,
      machines: 1,
      tracked: 15,
    });
    const [product] = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, loaded.itemId as string));
    expect(product?.name).toBe("Sample: Bracket assembly");
    expect(product?.supply).toBe("make");
    const [method] = await db
      .select()
      .from(itemMethodTable)
      .where(eq(itemMethodTable.itemId, product?.id as string));
    expect(method?.status).toBe("active");
    const [order] = await db
      .select()
      .from(workOrderTable)
      .where(eq(workOrderTable.id, loaded.workOrderId as string));
    expect(order).toMatchObject({ status: "draft", itemId: product?.id });
    expect(
      await db
        .select()
        .from(workOrderOperationTable)
        .where(eq(workOrderOperationTable.workOrderId, order?.id as string)),
    ).toHaveLength(2);
    const [onHand] = await db
      .select({ total: sql<string>`sum(${inventoryBalanceTable.onHand})` })
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.workspaceId, ws));
    expect(Number(onHand?.total)).toBe(640);
    const [machine] = await db
      .select()
      .from(machineSourceTable)
      .where(eq(machineSourceTable.workspaceId, ws));
    expect(machine?.name).toBe("Sample: Laser cutter signal");
    const sampleProject = await db
      .select()
      .from(schema.projectTable)
      .where(
        and(
          eq(schema.projectTable.workspaceId, ws),
          eq(schema.projectTable.name, "Sample: Production"),
        ),
      );
    expect(sampleProject).toHaveLength(1);

    expect((await s.load(s.owner)).status).toBe(409);
    expect(await countOf(moduleSampleRecordTable, ws)).toBe(15);

    const removed = await ok<Removed>(await s.remove(s.owner));
    expect(removed).toMatchObject({ removed: 14, kept: 0 });
    expect(removed.state).toEqual({
      loaded: false,
      loadedAt: null,
      recordCount: 0,
      workOrderId: null,
      itemId: null,
    });
    expect(await plantCounts(ws)).toEqual({
      items: 0,
      methods: 0,
      bomLines: 0,
      operations: 0,
      workCenters: 0,
      sites: 0,
      bins: 0,
      register: 0,
      documents: 0,
      ledger: 0,
      balances: 0,
      customers: 0,
      suppliers: 0,
      supplierItems: 0,
      workOrders: 0,
      machines: 0,
      tracked: 0,
    });
    const [trashed] = await db
      .select({ deletedAt: schema.projectTable.deletedAt })
      .from(schema.projectTable)
      .where(eq(schema.projectTable.id, sampleProject[0]?.id as string));
    expect(trashed?.deletedAt).toBeTruthy();

    // Removed, it can be loaded again.
    expect((await s.load(s.owner)).status).toBe(200);

    const audit = (await auditRows(ws)).filter((row) =>
      row.action.startsWith("workspace.sample_data"),
    );
    expect(audit.map((row) => row.action)).toEqual([
      "workspace.sample_data_loaded",
      "workspace.sample_data_removed",
      "workspace.sample_data_loaded",
    ]);
    expect(audit[0]?.metadata).toMatchObject({ appKey: "plant", records: 14 });
    expect(audit[1]?.metadata).toMatchObject({ removed: 14, kept: 0 });
  });

  it("removes the opening stock's cost layers, first in, first out", async () => {
    const s = await scene();
    const ws = s.workspace.id;
    await saveFinanceSettings({
      workspaceId: ws,
      userId: s.owner.id,
      patch: { costingMethod: "fifo" },
    });
    await ok<State>(await s.load(s.owner));
    expect(await countOf(costLayerTable, ws)).toBe(3);
    const removed = await ok<Removed>(await s.remove(s.owner));
    expect(removed).toMatchObject({ removed: 14, kept: 0 });
    expect(await countOf(costLayerTable, ws)).toBe(0);
    expect(await plantCounts(ws)).toMatchObject({ ledger: 0, balances: 0 });
  });

  it("keeps what people's own work uses", async () => {
    const s = await scene();
    const ws = s.workspace.id;
    const loaded = await ok<State>(await s.load(s.owner));
    // A real order for the sample product: it uses the product, its parts
    // (material) and both work centers (operations).
    const own = await ok<{ id: string }>(
      await s.call(s.owner, "POST", `/production/${ws}/orders`, {
        itemId: loaded.itemId,
        quantity: "2",
        projectId: s.project.id,
      }),
    );

    const removed = await ok<Removed>(await s.remove(s.owner));
    // Kept: the product, its three parts, both work centers and the site
    // they stand on.
    expect(removed).toMatchObject({ removed: 7, kept: 7 });
    expect(removed.state).toMatchObject({
      loaded: false,
      recordCount: 0,
      itemId: null,
    });
    const counts = await plantCounts(ws);
    expect(counts).toMatchObject({
      items: 4,
      workCenters: 2,
      sites: 1,
      bins: 0,
      documents: 0,
      ledger: 0,
      balances: 0,
      customers: 0,
      suppliers: 0,
      machines: 0,
      workOrders: 1,
      tracked: 0,
    });
    const [left] = await db
      .select({ id: workOrderTable.id })
      .from(workOrderTable)
      .where(eq(workOrderTable.workspaceId, ws));
    expect(left?.id).toBe(own.id);
    // From now on the kept records are the workspace's own.
    expect((await s.remove(s.owner)).status).toBe(404);
  });

  it("refuses members, missing rights, Items off and other workspaces", async () => {
    const s = await scene();
    const ws = s.workspace.id;
    expect((await s.state(s.member)).status).toBe(403);
    expect((await s.load(s.member)).status).toBe(403);
    expect((await s.remove(s.member)).status).toBe(403);
    expect((await s.remove(s.owner)).status).toBe(404);

    // Maintenance is on, so its machine needs machine_signal:manage.
    await adminWithout(ws, { machine_signal: ["manage"] });
    const refused = await s.load(s.admin);
    expect(refused.status).toBe(403);
    expect(await plantCounts(ws)).toMatchObject({
      items: 0,
      workCenters: 0,
      sites: 0,
      tracked: 0,
    });

    const other = await createWorkspaceMember({ role: "owner" });
    expect([403, 404]).toContain((await s.state(other.user, ws)).status);
    expect([403, 404]).toContain((await s.load(other.user, ws)).status);
    expect([403, 404]).toContain((await s.remove(other.user, ws)).status);

    const off = await scene(["inventory", "production"]);
    const disabled = await off.load(off.owner);
    expect(disabled.status).toBe(403);
    expect((await disabled.json()).code).toBe("APP_DISABLED");
    expect(await countOf(moduleSampleRecordTable, off.workspace.id)).toBe(0);
  });

  it("skips the parts whose app is off and reuses the workspace's site", async () => {
    const s = await scene(["items"]);
    const ws = s.workspace.id;
    const [site] = await db
      .insert(siteTable)
      .values({ workspaceId: ws, code: "MAIN", name: "Main plant" })
      .returning();
    // Without Maintenance, Inventory, Sales or Purchasing their rights are
    // not needed.
    await adminWithout(ws, {
      machine_signal: ["manage"],
      stock: ["adjust"],
      customer: ["create"],
      supplier: ["create"],
      work_order: ["create"],
    });
    const loaded = await ok<State>(await s.load(s.admin));
    // 2 work centers, 3 parts and the product; the site was there.
    expect(loaded).toMatchObject({ recordCount: 6, workOrderId: null });
    expect(loaded.itemId).toBeTruthy();
    expect(await plantCounts(ws)).toMatchObject({
      items: 4,
      workCenters: 2,
      sites: 1,
      bins: 0,
      documents: 0,
      customers: 0,
      suppliers: 0,
      workOrders: 0,
      machines: 0,
    });
    const centers = await db
      .select({ siteId: workCenterTable.siteId })
      .from(workCenterTable)
      .where(eq(workCenterTable.workspaceId, ws));
    expect(centers.map((row) => row.siteId)).toEqual([site?.id, site?.id]);

    const removed = await ok<Removed>(await s.remove(s.admin));
    expect(removed).toMatchObject({ removed: 6, kept: 0 });
    expect(await plantCounts(ws)).toMatchObject({
      items: 0,
      methods: 0,
      workCenters: 0,
      sites: 1,
      tracked: 0,
    });
  });
});

describe("Sales, Service, People and Scheduling checklists", () => {
  it("ticks each step once its record exists", async () => {
    const s = await scene();
    const ws = s.workspace.id;
    const steps = async (appKey: string) =>
      Object.fromEntries(
        (await ok<Setup>(await s.setup(s.owner, appKey))).steps.map((step) => [
          step.key,
          step.done,
        ]),
      );
    expect(await steps("sales")).toEqual({
      firstCustomer: false,
      firstQuote: false,
      firstOrder: false,
    });
    expect(await steps("service")).toEqual({
      project: false,
      firstUnit: false,
      firstJob: false,
    });
    expect(await steps("people")).toEqual({
      firstProfile: false,
      firstSkill: false,
      firstShift: false,
    });
    expect(await steps("scheduling")).toEqual({
      hours: false,
      firstPlan: false,
    });

    // The plant brings a customer and a work order (with its task).
    const loaded = await ok<State>(await s.load(s.owner));
    expect((await steps("sales")).firstCustomer).toBe(true);
    const [customer] = await db
      .select()
      .from(customerTable)
      .where(eq(customerTable.workspaceId, ws));
    const [order] = await db
      .select({ taskId: workOrderTable.taskId })
      .from(workOrderTable)
      .where(eq(workOrderTable.id, loaded.workOrderId as string));
    const customerId = customer?.id as string;

    // A draft quote and order do not count yet.
    await db.insert(salesQuoteTable).values({
      workspaceId: ws,
      number: "SQ-1",
      customerId,
      currency: "EUR",
    });
    await db.insert(salesOrderTable).values({
      workspaceId: ws,
      number: "SO-1",
      customerId,
      currency: "EUR",
    });
    expect(await steps("sales")).toEqual({
      firstCustomer: true,
      firstQuote: false,
      firstOrder: false,
    });
    await db
      .update(salesQuoteTable)
      .set({ status: "sent" })
      .where(eq(salesQuoteTable.workspaceId, ws));
    await db
      .update(salesOrderTable)
      .set({ status: "open" })
      .where(eq(salesOrderTable.workspaceId, ws));
    expect(await steps("sales")).toEqual({
      firstCustomer: true,
      firstQuote: true,
      firstOrder: true,
    });

    await db
      .insert(serviceSettingsTable)
      .values({ workspaceId: ws, jobProjectId: s.project.id });
    await db
      .insert(serviceUnitTable)
      .values({ workspaceId: ws, customerId, name: "Unit 1" });
    await db.insert(serviceJobTable).values({
      workspaceId: ws,
      number: "SJ-1",
      taskId: order?.taskId as string,
      customerId,
      currency: "EUR",
    });
    expect(await steps("service")).toEqual({
      project: true,
      firstUnit: true,
      firstJob: true,
    });

    await db
      .insert(memberProfileTable)
      .values({ workspaceId: ws, userId: s.member.id });
    await db.insert(skillTable).values({ workspaceId: ws, name: "Welding" });
    await db.insert(shiftTable).values({
      workspaceId: ws,
      name: "Early",
      startTime: "06:00",
      endTime: "14:00",
      days: [1, 2, 3, 4, 5],
    });
    expect(await steps("people")).toEqual({
      firstProfile: true,
      firstSkill: true,
      firstShift: true,
    });

    await db.insert(workspaceHolidayTable).values({
      workspaceId: ws,
      day: "2026-12-25",
      name: "Holiday",
    });
    expect(await steps("scheduling")).toEqual({
      hours: true,
      firstPlan: false,
    });
    // A run that found nothing to plan is no first plan yet.
    const run = {
      workspaceId: ws,
      trigger: "person",
      outcome: "done",
    } as const;
    await db.insert(scheduleRunTable).values(run);
    expect((await steps("scheduling")).firstPlan).toBe(false);
    await db.insert(scheduleRunTable).values({ ...run, operations: 2 });
    expect(await steps("scheduling")).toEqual({ hours: true, firstPlan: true });

    // Readers see a checklist; guests of another workspace do not.
    const other = await createWorkspaceMember({ role: "owner" });
    mockAuthenticatedSession(other.user);
    expect([403, 404]).toContain(
      (await s.call(other.user, "GET", `/workspace/${ws}/apps/sales/setup`))
        .status,
    );
  });
});
