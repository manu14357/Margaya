import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import db from "../../apps/api/src/database";
import * as schema from "../../apps/api/src/database/schema";
import { repairBalances } from "../../apps/api/src/inventory/balances";
import {
  startExportRunner,
  stopExportRunner,
} from "../../apps/api/src/task-export/runner";
import { settleWorkspaceRestores } from "../../apps/api/src/workspace-backup/restore/runs";
import { addDecimal } from "../../packages/apps/src";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { drainExports, exportScene } from "./helpers/task-exports";

// A restored workspace has to hold the same stock as the one backed up:
// every document, every movement, and balances that still add up.

// biome-ignore lint/suspicious/noExplicitAny: an answer read as plain JSON
type Json = Record<string, any>;

let storageDir: string;

beforeEach(async () => {
  stopExportRunner();
  await resetTestDatabase();
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-restore-stock-"));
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

async function plant() {
  const s = await exportScene();
  const { owner, workspaceId } = s;
  for (const appKey of [
    "items",
    "inventory",
    "purchasing",
    "quality",
    "lots",
  ]) {
    await db
      .insert(schema.workspaceAppTable)
      .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
  }
  const [unit] = await db
    .insert(schema.unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const [item] = await db
    .insert(schema.itemTable)
    .values({
      workspaceId,
      number: "P-1",
      kind: "part",
      name: "Plate",
      unitId: unit?.id ?? "",
      tracking: "quantity",
    })
    .returning();
  const [site] = await db
    .insert(schema.siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const bin = async (code: string) => {
    const [row] = await db
      .insert(schema.registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code })
      .returning();
    await db.insert(schema.inventoryLocationTable).values({
      registerItemId: row?.id ?? "",
      workspaceId,
      siteId: site?.id ?? "",
    });
    return row?.id ?? "";
  };
  const post = async (url: string, body: Json = {}) => {
    const response = await s.as(owner)("POST", url, body);
    const text = await response.text();
    expect([200, 201], `${url}: ${text}`).toContain(response.status);
    return JSON.parse(text) as Json;
  };
  const inventory = (url: string, body?: Json) =>
    post(`/inventory/${workspaceId}${url}`, body);
  return {
    s,
    owner,
    workspaceId,
    itemId: item?.id ?? "",
    siteId: site?.id ?? "",
    a: await bin("A"),
    b: await bin("B"),
    post,
    inventory,
  };
}

const TABLES = [
  schema.inventoryDocumentTable,
  schema.inventoryDocumentLineTable,
  schema.inventoryLedgerTable,
  schema.inventoryBalanceTable,
  schema.inventoryKanbanTable,
  schema.purchaseOrderTable,
  schema.purchaseOrderLineTable,
  schema.inventoryItemSettingsTable,
] as const;

const countRows = async (workspaceId: string) =>
  Promise.all(
    TABLES.map(
      async (table) =>
        (
          await db
            .select({ id: table.workspaceId })
            .from(table)
            .where(eq(table.workspaceId, workspaceId))
        ).length,
    ),
  );

async function backUpAndRestore(p: Awaited<ReturnType<typeof plant>>) {
  const started = await p.s.as(p.owner)("POST", "/workspace-backup", {
    workspaceId: p.workspaceId,
    includeFiles: true,
  });
  expect(started.status).toBe(200);
  const { id } = (await started.json()) as { id: string };
  await drainExports();
  const archive = await p.s.download(p.owner, id);
  mockAuthenticatedSession(p.owner);
  const response = await p.s.app.request(
    "/api/workspace-restore?fileName=b.zip&dryRun=false&name=Copy",
    {
      method: "POST",
      body: archive,
      headers: { "Content-Type": "application/zip" },
    },
  );
  expect(response.status).toBe(202);
  const run = (await response.json()) as { id: string };
  await settleWorkspaceRestores();
  const done = await p.s.ok<Json>(
    p.owner,
    "GET",
    `/workspace-restore/${run.id}`,
  );
  expect(done.status, done.error ?? "").toBe("completed");
  return done as { workspaceId: string; report: Json };
}

/** Each balance against the sum of its movements. */
async function expectBalancesAddUp(workspaceId: string) {
  const balances = await db
    .select()
    .from(schema.inventoryBalanceTable)
    .where(eq(schema.inventoryBalanceTable.workspaceId, workspaceId));
  const ledger = await db
    .select()
    .from(schema.inventoryLedgerTable)
    .where(eq(schema.inventoryLedgerTable.workspaceId, workspaceId));
  for (const balance of balances) {
    const sum = ledger
      .filter(
        (row) =>
          row.itemId === balance.itemId &&
          row.siteId === balance.siteId &&
          (row.binId ?? "") === balance.binKey &&
          (row.lotId ?? "") === balance.lotKey,
      )
      .reduce((total, row) => addDecimal(total, row.quantity), "0");
    expect(addDecimal(balance.onHand, "0")).toBe(sum);
  }
  return balances.map((row) => addDecimal(row.onHand, "0")).sort();
}

describe("restoring a workspace with stock", () => {
  it("keeps every document, movement and card, and balances that add up", async () => {
    const p = await plant();
    const { itemId, siteId, a, b } = p;
    const received = await p.inventory("/documents", {
      kind: "receipt",
      siteId,
      lines: [{ itemId, quantity: "100", toBinId: a }],
    });
    await p.inventory(`/documents/${received.id}/post`);
    const shipped = await p.inventory("/documents", {
      kind: "shipment",
      siteId,
      lines: [{ itemId, quantity: "7", fromBinId: a }],
    });
    await p.inventory(`/documents/${shipped.id}/post`);
    await p.inventory("/moves", {
      itemId,
      siteId,
      fromBinId: a,
      toBinId: b,
      quantity: "20",
    });
    const wrong = await p.inventory("/documents", {
      kind: "receipt",
      siteId,
      lines: [{ itemId, quantity: "3", toBinId: b }],
    });
    await p.inventory(`/documents/${wrong.id}/post`);
    await p.inventory(`/documents/${wrong.id}/void`, { reason: "Wrong part" });
    const card = await p.inventory("/kanban", {
      itemId,
      siteId,
      binId: b,
      fromBinId: a,
      quantity: "5",
      action: "transfer",
    });
    await p.inventory(`/kanban/${card.id}/scan`);

    const [supplier] = await db
      .insert(schema.supplierTable)
      .values({
        workspaceId: p.workspaceId,
        number: "SU-1",
        name: "Acme",
        currency: "USD",
        status: "active",
      })
      .returning();
    const order = await p.post(`/purchasing/${p.workspaceId}/orders`, {
      supplierId: supplier?.id,
      shipToSiteId: siteId,
      lines: [{ itemId, quantity: "4", unitPrice: "2", siteId }],
    });
    await p.post(`/purchasing/${p.workspaceId}/orders/${order.id}/release`, {
      acknowledgedWarnings: ["item_draft"],
    });
    const { lines } = await p.s.ok<Json>(
      p.owner,
      "GET",
      `/purchasing/${p.workspaceId}/orders/${order.id}`,
    );
    await p.post(`/purchasing/${p.workspaceId}/orders/${order.id}/receive`, {
      siteId,
      lines: [{ lineId: lines[0].id, quantity: "4", binId: a }],
    });

    const before = await countRows(p.workspaceId);
    expect(before.every((rows, index) => rows > 0 || index === 7)).toBe(true);
    const held = await expectBalancesAddUp(p.workspaceId);

    const { workspaceId } = await backUpAndRestore(p);
    expect(await countRows(workspaceId)).toEqual(before);
    expect(await expectBalancesAddUp(workspaceId)).toEqual(held);
    await repairBalances();
    expect(await expectBalancesAddUp(workspaceId)).toEqual(held);

    // The receipt still names its order, the new one.
    const documents = await db
      .select()
      .from(schema.inventoryDocumentTable)
      .where(eq(schema.inventoryDocumentTable.workspaceId, workspaceId));
    const [copy] = await db
      .select()
      .from(schema.purchaseOrderTable)
      .where(eq(schema.purchaseOrderTable.workspaceId, workspaceId));
    expect(documents.flatMap((document) => document.sourceId ?? [])).toEqual([
      copy?.id,
    ]);
  });

  it("keeps batches: their stock, dates, properties, numbers and counts", async () => {
    const p = await plant();
    const { siteId, a, b } = p;
    const [unit] = await db
      .select()
      .from(schema.unitTable)
      .where(eq(schema.unitTable.workspaceId, p.workspaceId));
    const [item] = await db
      .insert(schema.itemTable)
      .values({
        workspaceId: p.workspaceId,
        number: "B-1",
        kind: "part",
        name: "Resin",
        unitId: unit?.id ?? "",
        tracking: "batch",
      })
      .returning();
    const itemId = item?.id ?? "";
    const lots = `/lots/${p.workspaceId}/items/${itemId}`;
    await p.s.ok(p.owner, "PATCH", `${lots}/settings`, {
      ownNumbers: true,
      shelfLifeMode: "on_receipt",
    });
    const settings = await p.s.ok<Json>(p.owner, "PUT", `${lots}/properties`, {
      properties: [{ label: "Heat", type: "text", required: true }],
    });
    const heat = settings.properties[0].id as string;
    const receipt = await p.inventory("/documents", {
      kind: "receipt",
      siteId,
      lines: [
        {
          itemId,
          quantity: "9",
          toBinId: a,
          lots: [
            {
              number: "R-77",
              quantity: "5",
              expiresOn: "2031-05-01",
              properties: { [heat]: "H1" },
            },
            {
              quantity: "4",
              expiresOn: "2032-05-01",
              properties: { [heat]: "H2" },
            },
          ],
        },
      ],
    });
    const posted = await p.inventory(`/documents/${receipt.id}/post`);
    const [first] = posted.lines[0].lots as Json[];
    await p.inventory("/moves", {
      itemId,
      siteId,
      fromBinId: a,
      toBinId: b,
      quantity: "2",
      lots: [{ lotId: first?.lot.id, quantity: "2" }],
    });
    await p.post(`/lots/${p.workspaceId}/lots/${first?.lot.id}/hold`, {
      reason: "Cloudy",
    });
    const count = await p.inventory("/counts", { siteId });
    await p.inventory(`/counts/${count.id}/start`);

    const read = async (workspaceId: string) => {
      const found = await db
        .select()
        .from(schema.lotTable)
        .where(eq(schema.lotTable.workspaceId, workspaceId));
      const numbers = new Map(found.map((lot) => [lot.id, lot.number]));
      const properties = await db
        .select()
        .from(schema.lotPropertyTable)
        .where(eq(schema.lotPropertyTable.workspaceId, workspaceId));
      const lines = await db
        .select()
        .from(schema.inventoryCountLineTable)
        .where(eq(schema.inventoryCountLineTable.workspaceId, workspaceId));
      const lineLots = await db
        .select()
        .from(schema.inventoryDocumentLineLotTable)
        .where(
          eq(schema.inventoryDocumentLineLotTable.workspaceId, workspaceId),
        );
      const balances = await db
        .select()
        .from(schema.inventoryBalanceTable)
        .where(eq(schema.inventoryBalanceTable.workspaceId, workspaceId));
      const sequences = await db
        .select()
        .from(schema.numberSequenceTable)
        .where(eq(schema.numberSequenceTable.workspaceId, workspaceId));
      const items = new Set(found.map((lot) => lot.itemId));
      const documents = await db
        .select({ id: schema.inventoryDocumentTable.id })
        .from(schema.inventoryDocumentTable)
        .where(eq(schema.inventoryDocumentTable.workspaceId, workspaceId));
      const heatId = properties[0]?.id ?? "";
      return {
        lots: found
          .map((lot) => [
            lot.number,
            lot.status,
            lot.expiresOn,
            lot.properties[heatId],
            documents.some((row) => row.id === lot.sourceDocumentId),
          ])
          .sort(),
        stock: balances
          .filter((row) => row.lotId)
          .map((row) => [numbers.get(row.lotKey), addDecimal(row.onHand, "0")])
          .sort(),
        count: lines
          .map((row) => [
            numbers.get(row.lotId ?? ""),
            row.lotKey === row.lotId,
          ])
          .sort(),
        lineLots: lineLots
          .map((row) => [numbers.get(row.lotId ?? ""), row.quantity])
          .sort(),
        ownSequence: sequences
          .filter((row) =>
            [...items].some((id) => row.key === `lot_item_${id}`),
          )
          .map((row) => [row.prefix, row.next]),
      };
    };
    const before = await read(p.workspaceId);
    expect(before.stock).toHaveLength(3);
    expect(before.count).toHaveLength(3);
    expect(before.ownSequence).toEqual([["B-1-", 2]]);
    const held = await expectBalancesAddUp(p.workspaceId);

    const { workspaceId, report } = await backUpAndRestore(p);
    expect(await read(workspaceId), JSON.stringify(report)).toEqual(before);
    expect(await expectBalancesAddUp(workspaceId)).toEqual(held);
    expect(await repairBalances()).toBe(0);
  });

  it("clears a link to a record that was left out instead of losing the row", async () => {
    const p = await plant();
    const { itemId, siteId, a } = p;
    const projectId = p.s.web.project.id;
    // A checklist goes with its project, which sits in the trash.
    const [checklist] = await db
      .insert(schema.inspectionChecklistTable)
      .values({
        workspaceId: p.workspaceId,
        projectId,
        name: "Incoming",
      })
      .returning();
    await db.insert(schema.inventoryItemSettingsTable).values({
      workspaceId: p.workspaceId,
      itemId,
      siteId,
      minQuantity: "5",
      defaultBinId: a,
      inspectOnReceipt: true,
      inspectionChecklistId: checklist?.id,
    });
    await db
      .update(schema.projectTable)
      .set({ deletedAt: new Date() })
      .where(eq(schema.projectTable.id, projectId));

    const { workspaceId } = await backUpAndRestore(p);
    const settings = await db
      .select()
      .from(schema.inventoryItemSettingsTable)
      .where(eq(schema.inventoryItemSettingsTable.workspaceId, workspaceId));
    expect(settings).toHaveLength(1);
    expect(settings[0]).toMatchObject({
      inspectOnReceipt: true,
      inspectionChecklistId: null,
    });
    expect(Number(settings[0]?.minQuantity)).toBe(5);
  });
});
