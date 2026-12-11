import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  costRateTable,
  productionSettingsTable,
  timeEntryTable,
  workOrderCostTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderRecordTable,
  workOrderTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  startExportRunner,
  stopExportRunner,
} from "../../apps/api/src/task-export/runner";
import { settleWorkspaceRestores } from "../../apps/api/src/workspace-backup/restore/runs";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import {
  floorScene,
  type Json,
  ok,
  orderRow,
} from "./helpers/production-floor";
import { drainExports } from "./helpers/task-exports";

// A finished work order through a workspace backup and back: what was
// reported and taken back, its costs and its confirmed record, all under new
// ids and without the colleagues, who don't come along with an owner's
// restore.

let storageDir: string;

beforeEach(async () => {
  stopExportRunner();
  await resetTestDatabase();
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-work-orders-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

afterAll(() => {
  startExportRunner();
});

const { app } = createApp();

/** Counters, reports and ledger rows, with names instead of ids. */
async function contents(orderId: string) {
  const order = await orderRow(orderId);
  const operations = await db
    .select()
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, orderId))
    .orderBy(workOrderOperationTable.position);
  const name = (id: string | null) =>
    operations.find((operation) => operation.id === id)?.name ?? null;
  const reports = await db
    .select()
    .from(workOrderQuantityTable)
    .where(eq(workOrderQuantityTable.workOrderId, orderId))
    .orderBy(workOrderQuantityTable.recordedAt);
  const costs = await db
    .select()
    .from(workOrderCostTable)
    .where(eq(workOrderCostTable.workOrderId, orderId));
  const rowOf = (rows: { id: string; quantity: string | null }[], id: string) =>
    rows.find((row) => row.id === id)?.quantity;
  return {
    order: [
      order.number,
      order.status,
      order.completedQuantity,
      order.scrappedQuantity,
      order.receivedQuantity,
    ],
    operations: operations.map((operation) => [
      operation.name,
      operation.status,
      operation.goodQuantity,
      operation.scrappedQuantity,
      operation.reworkedQuantity,
    ]),
    reports: reports.map((row) => ({
      operation: name(row.operationId),
      kind: row.kind,
      quantity: Number(row.quantity),
      // The quantity of the report this one takes back.
      takesBack: row.reversesId && Number(rowOf(reports, row.reversesId)),
    })),
    costs: costs
      .map((row) =>
        [
          name(row.operationId),
          row.kind,
          row.amount,
          row.currency,
          row.quantity,
          row.entryDate,
          row.sourceType,
          row.note,
        ].join("|"),
      )
      .sort(),
  };
}

it("keeps reports, costs and a record that still is current", async () => {
  const s = await floorScene();
  const { workspaceId, owner } = s;
  await db.insert(workspaceAppTable).values({
    workspaceId,
    appKey: "costing",
    enabled: true,
    enabledBy: owner.id,
  });
  await db.insert(costRateTable).values({
    workspaceId,
    kind: "labour",
    subjectType: "default",
    subjectId: "",
    rateMinor: 6000,
    validFrom: "2020-01-01",
  });
  await db
    .update(productionSettingsTable)
    .set({ requireRecordReview: true })
    .where(eq(productionSettingsTable.workspaceId, workspaceId));
  const ben = await addWorkspaceMember(workspaceId, "member");
  const ada = await addWorkspaceMember(workspaceId, "member");

  // Four too many, taken back, then everything good.
  const { id, cut, weld, paint, taskId } = s.first;
  const wrong = await ok(await s.good(ben, cut, "4"));
  await ok(
    await s.act(ben, cut, `reports/${wrong.ids[0]}/reverse`, {
      note: "Miscount",
    }),
  );
  await ok(await s.act(ben, cut, "finish", { good: "10" }));
  await ok(await s.act(ada, weld, "finish", { good: "10" }));
  await ok(await s.act(ben, paint, "finish", { good: "10" }));
  expect((await orderRow(id)).status).toBe("completed");

  // Two colleagues at one operation, and the owner.
  const startTime = new Date("2026-06-01T08:00:00Z");
  await db.insert(timeEntryTable).values(
    [ben, ada, owner].map((person, index) => ({
      taskId,
      operationId: cut,
      userId: person.id,
      workKind: "labour" as const,
      startTime,
      endTime: new Date(startTime.getTime() + (index + 1) * 1_800_000),
      duration: (index + 1) * 1800,
    })),
  );
  const call = async (
    workspace: string,
    orderId: string,
    method: string,
    rest: string,
    body?: Json,
  ) =>
    ok(
      await s.request(
        owner,
        method,
        `/production/${workspace}/orders/${orderId}/${rest}`,
        body,
      ),
    );
  await call(workspaceId, id, "POST", "cost/price");
  await call(workspaceId, id, "POST", "cost/entries", {
    amount: "40.5",
    note: "Plating",
  });
  await call(workspaceId, id, "POST", "records", {});
  await call(workspaceId, id, "POST", "records/1/confirm");

  const before = await contents(id);
  expect(before.reports).toHaveLength(5);
  const atCut = before.reports.filter((row) => row.operation === "Cut");
  // Not by time: the database stamps the one that takes another back.
  expect(atCut.sort((a, b) => a.quantity - b.quantity)).toEqual([
    { operation: "Cut", kind: "good", quantity: -4, takesBack: 4 },
    { operation: "Cut", kind: "good", quantity: 4, takesBack: null },
    { operation: "Cut", kind: "good", quantity: 10, takesBack: null },
  ]);
  const costs = await call(workspaceId, id, "GET", "cost");
  expect(costs.totals).toMatchObject({ labour: "180", other: "40.5" });

  const queued = await ok(
    await s.request(owner, "POST", "/workspace-backup", {
      workspaceId,
      includeFiles: false,
    }),
  );
  await drainExports();
  mockAuthenticatedSession(owner);
  const download = await app.request(`/api/task-export/${queued.id}/download`);
  expect(download.status).toBe(200);
  const archive = Buffer.from(await download.arrayBuffer());
  mockAuthenticatedSession(owner);
  const started = await app.request(
    "/api/workspace-restore?fileName=backup.zip&dryRun=false&name=Restored",
    {
      method: "POST",
      body: archive,
      headers: { "Content-Type": "application/zip" },
    },
  );
  expect(started.status, await started.clone().text()).toBe(202);
  const { id: restoreId } = (await started.json()) as { id: string };
  await settleWorkspaceRestores();
  const restored = await ok(
    await s.request(owner, "GET", `/workspace-restore/${restoreId}`),
  );
  expect(restored.status, JSON.stringify(restored)).toBe("completed");
  const copy = restored.workspaceId as string;
  expect(copy).not.toBe(workspaceId);

  const [order] = await db
    .select()
    .from(workOrderTable)
    .where(eq(workOrderTable.workspaceId, copy));
  if (!order) throw new Error("The order is gone");
  expect(order.id).not.toBe(id);
  // Every report, what takes one back, the counters and the ledger.
  expect(await contents(order.id)).toEqual(before);
  const after = await call(copy, order.id, "GET", "cost");
  expect(after.totals).toEqual(costs.totals);
  expect(after.unpriced).toEqual(costs.unpriced);
  expect(after.operations.map((row: Json) => [row.name, row.amount])).toEqual(
    costs.operations.map((row: Json) => [row.name, row.amount]),
  );

  // The colleagues are gone from the rows; the record still holds.
  const people = await db
    .select({ userId: timeEntryTable.userId })
    .from(timeEntryTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, timeEntryTable.operationId),
    )
    .where(eq(workOrderOperationTable.workOrderId, order.id));
  expect(people.filter((row) => row.userId === null)).toHaveLength(2);
  const records = await call(copy, order.id, "GET", "records");
  expect(records).toMatchObject({
    changed: false,
    changes: [],
    canSave: false,
    versions: [{ version: 1, status: "confirmed" }],
  });

  // A real change still counts, and only that change is named.
  const [operation] = await db
    .select({ id: workOrderOperationTable.id })
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, order.id))
    .orderBy(workOrderOperationTable.position);
  const [extra] = await db
    .insert(timeEntryTable)
    .values({
      taskId: order.taskId,
      operationId: operation?.id,
      userId: owner.id,
      workKind: "labour",
      startTime,
      endTime: new Date(startTime.getTime() + 60_000),
      duration: 60,
    })
    .returning();
  expect(await call(copy, order.id, "GET", "records")).toMatchObject({
    changed: true,
    changes: [
      {
        section: "time",
        field: "labourSeconds",
        before: "5400",
        after: "5460",
      },
    ],
  });
  await db.delete(timeEntryTable).where(eq(timeEntryTable.id, extra?.id ?? ""));

  // The settings ask for a confirmed record, and this one is.
  await call(copy, order.id, "POST", "close", {});
  expect((await orderRow(order.id)).status).toBe("closed");
  const [record] = await db
    .select({ status: workOrderRecordTable.status })
    .from(workOrderRecordTable)
    .where(eq(workOrderRecordTable.workOrderId, order.id));
  expect(record?.status).toBe("confirmed");
});
