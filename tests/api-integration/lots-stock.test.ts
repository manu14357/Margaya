import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { beforeEach, describe, expect, it } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db, { type schema } from "../../apps/api/src/database";
import {
  auditLogTable,
  inventoryBalanceTable,
  inventoryItemSettingsTable,
  inventoryLedgerTable,
  inventoryLocationTable,
  inventorySiteSettingsTable,
  itemTable,
  lotSettingsTable,
  lotTable,
  numberSequenceTable,
  projectMemberTable,
  projectTable,
  registerItemTable,
  siteTable,
  unitConversionTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { repairBalances } from "../../apps/api/src/inventory/balances";
import {
  type PostSourceDocumentInput,
  postSourceDocument,
  registerDocumentSource,
} from "../../apps/api/src/inventory-document/post-source";
import { documentSource } from "../../apps/api/src/inventory-document/sources";
import { checkLevels } from "../../apps/api/src/inventory-stock/kanban-refill";
import { withSafePosting } from "../../apps/api/src/utils/posting";
import { addDecimal } from "../../packages/apps/src";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Batches and serial numbers in stock, through the real routes: every
// quantity of a tracked item names its lots, stock is kept per lot, lots that
// can't be used are never available, and every step can be taken back.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene(
  apps: string[] = ["items", "inventory", "lots", "quality"],
) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const member = await addWorkspaceMember(workspaceId, "member");
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const guest = await addWorkspaceMember(workspaceId, "guest");
  for (const appKey of apps) {
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
  }
  const unit = async (code: string) => {
    const [row] = await db
      .insert(unitTable)
      .values({
        workspaceId,
        code,
        name: code,
        dimension: "count",
        decimals: code === "EA" ? 3 : 0,
      })
      .returning();
    return row?.id ?? "";
  };
  const each = await unit("EA");
  const box = await unit("BOX");
  await db.insert(unitConversionTable).values({
    workspaceId,
    fromUnitId: box,
    toUnitId: each,
    factor: "12",
  });
  const item = async (
    number: string,
    tracking: "quantity" | "batch" | "serial" = "batch",
  ) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: `Part ${number}`,
        unitId: each,
        tracking,
      })
      .returning();
    return row?.id ?? "";
  };
  const site = async (code: string) => {
    const [row] = await db
      .insert(siteTable)
      .values({ workspaceId, code, name: code })
      .returning();
    return row?.id ?? "";
  };
  const main = await site("MAIN");
  const bin = async (code: string, siteId = main, nettable = true) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code })
      .returning();
    const id = row?.id ?? "";
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: id, workspaceId, siteId, nettable });
    return id;
  };
  const { app } = createApp();
  const at = async (as: User, method: string, path: string, body?: unknown) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const call = (as: User, method: string, path: string, body?: unknown) =>
    at(as, method, `/inventory/${workspaceId}${path}`, body);
  const lots = (as: User, method: string, path: string, body?: unknown) =>
    at(as, method, `/lots/${workspaceId}${path}`, body);
  const send = async (path: string, body: unknown = {}, as: User = owner) =>
    ok(await call(as, "POST", path, body));
  const draft = (kind: string, line: Json, extra: Json = {}) =>
    send("/documents", { kind, siteId: main, lines: [line], ...extra });
  const post = (document: Json, body: Json = {}) =>
    call(owner, "POST", `/documents/${document.id}/post`, body);
  /** Receives lots into a bin and answers the posted document. */
  const receive = async (
    itemId: string,
    binId: string | null,
    named: Json[],
    quantity = named.reduce(
      (sum, lot) => addDecimal(sum, lot.quantity as string),
      "0",
    ),
  ) =>
    ok(
      await post(
        await draft("receipt", {
          itemId,
          quantity,
          toBinId: binId,
          lots: named,
        }),
      ),
    );
  const available = async (itemId: string) => {
    const { items } = await ok(
      await call(owner, "GET", `/stock/item-options?ids=${itemId}`),
    );
    return (items as Json[]).find((row) => row.id === itemId)?.available;
  };
  return {
    app,
    owner,
    member,
    viewer,
    guest,
    workspaceId,
    main,
    box,
    item,
    site,
    bin,
    at,
    call,
    lots,
    send,
    draft,
    post,
    receive,
    available,
  };
}

type Scene = Awaited<ReturnType<typeof scene>>;

async function ok(response: Response): Promise<Json> {
  const text = await response.clone().text();
  expect([200, 201], text).toContain(response.status);
  return JSON.parse(text) as Json;
}

async function refused(response: Response) {
  const text = await response.text();
  let body: Json = {};
  try {
    body = JSON.parse(text) as Json;
  } catch {
    // A plain message.
  }
  return {
    status: response.status,
    codes: ((body.problems ?? []) as Json[]).map((entry) => entry.code),
    code: body.code,
    text,
  };
}

/** Lot number to what is on hand, optionally in one bin. */
async function stockOf(itemId: string, binId?: string) {
  const rows = await db
    .select({ number: lotTable.number, onHand: inventoryBalanceTable.onHand })
    .from(inventoryBalanceTable)
    .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
    .where(
      and(
        eq(inventoryBalanceTable.itemId, itemId),
        binId ? eq(inventoryBalanceTable.binKey, binId) : undefined,
      ),
    );
  const stock: Record<string, string> = {};
  for (const row of rows) {
    const key = row.number ?? "";
    const sum = addDecimal(stock[key] ?? "0", row.onHand);
    if (sum === "0") delete stock[key];
    else stock[key] = sum;
  }
  return stock;
}

const lotNamed = async (itemId: string, number: string) => {
  const [row] = await db
    .select()
    .from(lotTable)
    .where(and(eq(lotTable.itemId, itemId), eq(lotTable.number, number)));
  if (!row) throw new Error(`no lot ${number}`);
  return row;
};

/** The books add up: nothing for the nightly check to repair. */
async function expectSoundBooks() {
  expect(await repairBalances()).toBe(0);
}

describe("receiving and shipping", () => {
  it("wants every tracked quantity to name its lots, exactly", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    const line = { itemId, quantity: "5", toBinId: shelf };
    const without = await s.draft("receipt", line);
    expect(await refused(await s.post(without))).toMatchObject({
      status: 422,
      codes: ["lot_missing"],
    });
    const short = await s.draft("receipt", {
      ...line,
      lots: [{ number: "L1", quantity: "3" }],
    });
    expect(await refused(await s.post(short))).toMatchObject({
      status: 422,
      codes: ["lots_do_not_add_up"],
    });
    expect(await stockOf(itemId)).toEqual({});

    // A typed number and the next free one; a box is counted in pieces.
    const posted = await ok(
      await s.post(
        await s.draft("receipt", {
          itemId,
          quantity: "1",
          unitId: s.box,
          toBinId: shelf,
          lots: [{ number: "Heat 7", quantity: "8" }, { quantity: "4" }],
        }),
      ),
    );
    const named = posted.lines[0].lots as Json[];
    expect(named.map((lot) => lot.quantity)).toEqual(["8", "4"]);
    expect(named[0]?.lot).toMatchObject({
      number: "Heat 7",
      status: "available",
    });
    const next = named[1]?.lot.number as string;
    expect(next).toMatch(/\d/);
    expect(await stockOf(itemId, shelf)).toEqual({
      "Heat 7": "8",
      [next]: "4",
    });

    // The same number again is the same batch, in any case.
    await s.receive(itemId, shelf, [{ number: "heat 7", quantity: "2" }]);
    expect(await stockOf(itemId, shelf)).toEqual({
      "Heat 7": "10",
      [next]: "4",
    });

    // Items without lots refuse them.
    const plain = await s.item("Q-1", "quantity");
    const wrong = await s.call(s.owner, "POST", "/documents", {
      kind: "receipt",
      siteId: s.main,
      lines: [
        {
          itemId: plain,
          quantity: "1",
          lots: [{ number: "X", quantity: "1" }],
        },
      ],
    });
    expect(wrong.status).toBe(400);
    await expectSoundBooks();
  });

  it("ships named lots, and never more than a lot has", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    await s.receive(itemId, shelf, [
      { number: "A", quantity: "5" },
      { number: "B", quantity: "5" },
    ]);
    const a = await lotNamed(itemId, "A");
    const b = await lotNamed(itemId, "B");
    const ship = (named: Json[], quantity: string) =>
      s.draft("shipment", {
        itemId,
        quantity,
        fromBinId: shelf,
        lots: named,
      });
    const unnamed = await s.draft("shipment", {
      itemId,
      quantity: "1",
      fromBinId: shelf,
    });
    expect((await refused(await s.post(unnamed))).codes).toEqual([
      "lot_missing",
    ]);
    // The item has ten, batch A only five.
    const tooMany = await s.post(
      await ship([{ lotId: a.id, quantity: "6" }], "6"),
    );
    expect(tooMany.status).toBe(422);
    const shipped = await ok(
      await s.post(
        await ship(
          [
            { lotId: a.id, quantity: "5" },
            { lotId: b.id, quantity: "1" },
          ],
          "6",
        ),
      ),
    );
    expect(await stockOf(itemId)).toEqual({ B: "4" });

    // Two people after the last of one batch.
    const first = await ship([{ lotId: b.id, quantity: "4" }], "4");
    const second = await ship([{ lotId: b.id, quantity: "4" }], "4");
    mockAuthenticatedSession(s.owner);
    const answers = await Promise.all(
      [first, second].map((document) =>
        s.app.request(
          `/api/inventory/${s.workspaceId}/documents/${document.id}/post`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
          },
        ),
      ),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 422]);
    expect(await stockOf(itemId)).toEqual({});

    // Taken back, each lot has its own again.
    await s.send(`/documents/${shipped.id}/void`, { reason: "Wrong truck" });
    expect(await stockOf(itemId)).toEqual({ A: "5", B: "1" });
    await expectSoundBooks();
  });

  it("refuses held, rejected and expired lots, and keeps them out of what is available", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    await s.receive(itemId, shelf, [
      { number: "GOOD", quantity: "5" },
      { number: "HELD", quantity: "5" },
      { number: "OLD", quantity: "5", expiresOn: "2020-01-31" },
    ]);
    const held = await lotNamed(itemId, "HELD");
    const old = await lotNamed(itemId, "OLD");
    // P4-5: an expired lot is on hand, never available.
    expect(await s.available(itemId)).toBe("10");
    await ok(
      await s.lots(s.owner, "POST", `/lots/${held.id}/hold`, {
        reason: "Scratches",
      }),
    );
    expect(await s.available(itemId)).toBe("5");
    const ship = async (lot: Json) =>
      s.post(
        await s.draft("shipment", {
          itemId,
          quantity: "1",
          fromBinId: shelf,
          lots: [{ quantity: "1", ...lot }],
        }),
      );
    expect(await refused(await ship({ lotId: held.id }))).toMatchObject({
      status: 422,
      codes: ["lot_on_hold"],
    });
    expect(await refused(await ship({ lotId: old.id }))).toMatchObject({
      status: 422,
      codes: ["lot_expired"],
    });

    // Both can still be moved to another shelf.
    const cage = await s.bin("CAGE");
    for (const lot of [held, old]) {
      await s.send("/moves", {
        itemId,
        siteId: s.main,
        fromBinId: shelf,
        toBinId: cage,
        quantity: "5",
        lots: [{ lotId: lot.id, quantity: "5" }],
      });
    }
    expect(await stockOf(itemId, cage)).toEqual({ HELD: "5", OLD: "5" });

    // With a reason, when the workspace allows that.
    await ok(
      await s.lots(s.owner, "PATCH", "/settings", {
        expiredPolicy: "block_with_reason",
      }),
    );
    expect((await refused(await ship({ lotId: old.id }))).status).toBe(422);
    const out = await s.post(
      await s.draft("shipment", {
        itemId,
        quantity: "1",
        fromBinId: cage,
        lots: [
          {
            lotId: old.id,
            quantity: "1",
            overrideReason: "Only for the test bench",
          },
        ],
      }),
    );
    expect((await ok(out)).lines[0].lots[0].overrideReason).toBe(
      "Only for the test bench",
    );
    await expectSoundBooks();
  });

  it("returns a rejected lot to the supplier, and ships it nowhere else", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    await s.receive(itemId, shelf, [{ number: "BAD", quantity: "5" }]);
    const bad = await lotNamed(itemId, "BAD");
    await ok(
      await s.lots(s.owner, "POST", `/lots/${bad.id}/reject`, {
        reason: "Cracked",
      }),
    );
    const ship = async (purpose: string) =>
      s.post(
        await s.draft(
          "shipment",
          {
            itemId,
            quantity: "5",
            fromBinId: shelf,
            lots: [{ lotId: bad.id, quantity: "5" }],
          },
          { purpose },
        ),
      );
    expect(await refused(await ship("customer"))).toMatchObject({
      status: 422,
      codes: ["lot_rejected"],
    });
    await ok(await ship("supplier_return"));
    expect(await stockOf(itemId, shelf)).toEqual({});
    await expectSoundBooks();
  });

  it("keeps one piece per serial number", async () => {
    const s = await scene();
    const itemId = await s.item("S-1", "serial");
    const shelf = await s.bin("SHELF");
    const two = await s.call(s.owner, "POST", "/documents", {
      kind: "receipt",
      siteId: s.main,
      lines: [
        {
          itemId,
          quantity: "2",
          toBinId: shelf,
          lots: [{ number: "SN1", quantity: "2" }],
        },
      ],
    });
    expect(await refused(two)).toMatchObject({
      status: 400,
      text: expect.stringContaining("one piece"),
    });
    const posted = await s.receive(itemId, shelf, [
      { number: "SN1", quantity: "1" },
      { quantity: "1" },
    ]);
    expect(posted.lines[0].lots).toHaveLength(2);
    const again = await s.draft("receipt", {
      itemId,
      quantity: "1",
      toBinId: shelf,
      lots: [{ number: "SN1", quantity: "1" }],
    });
    expect((await refused(await s.post(again))).codes).toContain(
      "serial_in_stock",
    );
    // Shipped, it may come back.
    const unit = await lotNamed(itemId, "SN1");
    await ok(
      await s.post(
        await s.draft("shipment", {
          itemId,
          quantity: "1",
          fromBinId: shelf,
          lots: [{ lotId: unit.id, quantity: "1" }],
        }),
      ),
    );
    await ok(await s.post(again));
    expect(Object.values(await stockOf(itemId))).toEqual(["1", "1"]);
    await expectSoundBooks();
  });

  it("asks for the expiry date and the properties the item wants", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    await ok(
      await s.lots(s.owner, "PATCH", `/items/${itemId}/settings`, {
        shelfLifeMode: "on_receipt",
      }),
    );
    const settings = await ok(
      await s.lots(s.owner, "PUT", `/items/${itemId}/properties`, {
        properties: [{ label: "Heat number", type: "text", required: true }],
      }),
    );
    const heat = settings.properties[0].id as string;
    const receipt = (lot: Json) =>
      s.draft("receipt", {
        itemId,
        quantity: "1",
        lots: [{ number: "L1", quantity: "1", ...lot }],
      });
    expect(
      (await refused(await s.post(await receipt({})))).codes.sort(),
    ).toEqual(["lot_expiry_missing", "lot_property_missing"]);
    await ok(
      await s.post(
        await receipt({
          expiresOn: "2031-05-01",
          properties: { [heat]: "H-77" },
        }),
      ),
    );
    expect(await lotNamed(itemId, "L1")).toMatchObject({
      expiresOn: "2031-05-01",
      properties: { [heat]: "H-77" },
    });

    // A fixed shelf life writes the date itself.
    const other = await s.item("B-2");
    await ok(
      await s.lots(s.owner, "PATCH", `/items/${other}/settings`, {
        shelfLifeMode: "fixed",
        shelfLifeDays: 10,
      }),
    );
    await s.receive(other, null, [
      { number: "L1", quantity: "1", manufacturedOn: "2026-01-01" },
    ]);
    expect((await lotNamed(other, "L1")).expiresOn).toBe("2026-01-11");
  });
});

describe("taking back", () => {
  it("corrects one lot of a line and voids the rest", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    const receipt = await s.receive(itemId, shelf, [
      { number: "A", quantity: "5" },
      { number: "B", quantity: "5" },
    ]);
    const line = receipt.lines[0];
    const path = `/documents/${receipt.id}/lines/${line.id}/correct`;
    // Two lots: the total alone does not say which one was wrong.
    const vague = await s.call(s.owner, "POST", path, {
      quantity: "8",
      note: "Miscounted",
    });
    expect(vague.status).toBe(400);
    const corrected = await s.send(path, {
      quantity: "8",
      lots: [{ id: line.lots[1].id, quantity: "3" }],
      note: "Miscounted",
    });
    expect(corrected.lines[0].lots[1]).toMatchObject({
      quantity: "5",
      correctedQuantity: "3",
    });
    expect(await stockOf(itemId)).toEqual({ A: "5", B: "3" });
    await s.send(`/documents/${receipt.id}/void`, { reason: "Not ours" });
    expect(await stockOf(itemId)).toEqual({});
    const rows = await db
      .select()
      .from(inventoryLedgerTable)
      .where(eq(inventoryLedgerTable.documentId, receipt.id));
    expect(rows.every((row) => row.lotId !== null)).toBe(true);
    await expectSoundBooks();
  });

  it("does not void a receipt whose batch has left, though another batch is there", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    const receipt = await s.receive(itemId, shelf, [
      { number: "A", quantity: "5" },
    ]);
    await s.receive(itemId, shelf, [{ number: "B", quantity: "50" }]);
    const a = await lotNamed(itemId, "A");
    await ok(
      await s.post(
        await s.draft("shipment", {
          itemId,
          quantity: "2",
          fromBinId: shelf,
          lots: [{ lotId: a.id, quantity: "2" }],
        }),
      ),
    );
    const answer = await s.call(
      s.owner,
      "POST",
      `/documents/${receipt.id}/void`,
      { reason: "Not ours" },
    );
    expect(answer.status).toBe(422);
    expect(await stockOf(itemId)).toEqual({ A: "3", B: "50" });
  });
});

describe("moving", () => {
  it("keeps lots on their way to another site, and takes them in by part", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    const north = await s.site("NORTH");
    await s.receive(itemId, shelf, [
      { number: "A", quantity: "5" },
      { number: "B", quantity: "5" },
    ]);
    const a = await lotNamed(itemId, "A");
    const b = await lotNamed(itemId, "B");
    const transfer = await s.draft(
      "transfer",
      {
        itemId,
        quantity: "8",
        fromBinId: shelf,
        lots: [
          { lotId: a.id, quantity: "5" },
          { lotId: b.id, quantity: "3" },
        ],
      },
      { toSiteId: north },
    );
    const shipped = await ok(await s.post(transfer));
    expect(await stockOf(itemId)).toEqual({ B: "2" });
    const line = shipped.lines[0];
    expect(line.lots.map((lot: Json) => lot.inTransit)).toEqual(["5", "3"]);
    const receive = (body: Json) =>
      s.call(s.owner, "POST", `/documents/${transfer.id}/receive`, body);

    // A part of two lots has to be named, within what is on its way.
    const part = { lineId: line.id, quantity: "4" };
    expect((await receive({ lines: [part] })).status).toBe(400);
    expect(
      (
        await receive({
          lines: [{ ...part, lots: [{ lotId: b.id, quantity: "4" }] }],
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    await ok(
      await receive({
        lines: [
          {
            ...part,
            lots: [
              { lotId: b.id, quantity: "3" },
              { lotId: a.id, quantity: "1" },
            ],
          },
        ],
      }),
    );
    expect(await stockOf(itemId)).toEqual({ A: "1", B: "5" });
    // The rest is one lot, so nobody has to say it.
    await ok(await receive({}));
    expect(await stockOf(itemId)).toEqual({ A: "5", B: "5" });
    await s.send(`/documents/${transfer.id}/void`, { reason: "Back again" });
    expect(await stockOf(itemId, shelf)).toEqual({ A: "5", B: "5" });
    await expectSoundBooks();
  });

  it("sets and adjusts one lot", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    await s.receive(itemId, shelf, [
      { number: "A", quantity: "5" },
      { number: "B", quantity: "5" },
    ]);
    const a = await lotNamed(itemId, "A");
    const adjust = (body: Json) =>
      s.call(s.owner, "POST", "/adjustments", {
        itemId,
        siteId: s.main,
        binId: shelf,
        note: "Found",
        ...body,
      });
    expect((await adjust({ mode: "set", quantity: "7" })).status).toBe(400);
    await ok(
      await adjust({
        mode: "set",
        quantity: "7",
        lots: [{ lotId: a.id, quantity: "7" }],
      }),
    );
    await ok(
      await adjust({
        mode: "add",
        quantity: "1",
        lots: [{ number: "C", quantity: "1" }],
      }),
    );
    await ok(
      await adjust({
        mode: "remove",
        quantity: "2",
        lots: [{ lotId: a.id, quantity: "2" }],
      }),
    );
    expect(await stockOf(itemId, shelf)).toEqual({ A: "5", B: "5", C: "1" });
    await expectSoundBooks();
  });

  it("refills a kanban card with the lots to take first, not counting one on hold", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const line = await s.bin("LINE");
    const store = await s.bin("STORE");
    await s.receive(itemId, line, [{ number: "HERE", quantity: "20" }]);
    await s.receive(itemId, store, [
      { number: "LATE", quantity: "30", expiresOn: "2039-01-01" },
      { number: "SOON", quantity: "10", expiresOn: "2031-01-01" },
    ]);
    await s.send("/kanban", {
      itemId,
      siteId: s.main,
      binId: line,
      quantity: "15",
      levelQuantity: "15",
      action: "transfer",
      fromBinId: store,
    });
    const check = () =>
      checkLevels({ workspaceId: s.workspaceId, itemIds: [itemId] });
    const refills = async () =>
      (await ok(await s.call(s.owner, "GET", "/documents?kind=transfer")))
        .documents as Json[];
    await check();
    expect(await refills()).toEqual([]);

    const here = await lotNamed(itemId, "HERE");
    await ok(
      await s.lots(s.owner, "POST", `/lots/${here.id}/hold`, {
        reason: "Scratches",
      }),
    );
    await check();
    await check();
    const asked = await refills();
    expect(asked).toHaveLength(1);
    const draft = await ok(
      await s.call(s.owner, "GET", `/documents/${asked[0]?.id}`),
    );
    expect(
      (draft.lines[0].lots as Json[]).map((lot) => [lot.number, lot.quantity]),
    ).toEqual([
      ["SOON", "10"],
      ["LATE", "5"],
    ]);
  });
});

describe("goods inspection", () => {
  it("holds the lots until the line passes, and rejects them when it fails", async () => {
    const s = await scene();
    const shelf = await s.bin("SHELF");
    await db.insert(inventorySiteSettingsTable).values({
      workspaceId: s.workspaceId,
      siteId: s.main,
      inspectionBinId: await s.bin("CHECK", s.main, false),
    });
    const run = async (number: string, result: "passed" | "failed") => {
      const itemId = await s.item(number);
      await db.insert(inventoryItemSettingsTable).values({
        workspaceId: s.workspaceId,
        itemId,
        siteId: s.main,
        inspectOnReceipt: true,
      });
      const receipt = await s.receive(itemId, shelf, [
        { number: "L1", quantity: "5" },
      ]);
      expect((await lotNamed(itemId, "L1")).status).toBe("on_hold");
      expect(await s.available(itemId)).toBe("0");
      const done = await s.send(
        `/documents/${receipt.id}/lines/${receipt.lines[0].id}/inspection`,
        { result },
      );
      return { itemId, receipt: done };
    };
    const passed = await run("B-1", "passed");
    expect((await lotNamed(passed.itemId, "L1")).status).toBe("available");
    await s.send(`/documents/${passed.receipt.id}/put-away`, {
      lines: [
        {
          lineId: passed.receipt.lines[0].id,
          quantity: "5",
          toBinId: shelf,
        },
      ],
    });
    expect(await stockOf(passed.itemId, shelf)).toEqual({ L1: "5" });
    expect(await s.available(passed.itemId)).toBe("5");

    const failed = await run("B-2", "failed");
    expect((await lotNamed(failed.itemId, "L1")).status).toBe("rejected");
    expect(await s.available(failed.itemId)).toBe("0");
  });
});

describe("counting", () => {
  it("counts each lot, and asks before a number becomes a new one", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    await s.receive(itemId, shelf, [
      { number: "A", quantity: "5" },
      { number: "B", quantity: "5" },
    ]);
    const a = await lotNamed(itemId, "A");
    const b = await lotNamed(itemId, "B");
    const count = await s.send("/counts", { siteId: s.main, blind: false });
    const base = `/counts/${count.id}`;
    await s.send(`${base}/start`);
    const { lines } = await ok(await s.call(s.owner, "GET", `${base}/lines`));
    expect(
      (lines as Json[]).map((line) => [line.lot?.number, line.systemQuantity]),
    ).toEqual([
      ["A", "5"],
      ["B", "5"],
    ]);
    const enter = (lot: Json | undefined, quantity: string) =>
      s.call(s.owner, "POST", `${base}/entries`, {
        itemId,
        binId: shelf,
        quantity,
        lot,
      });
    expect((await enter(undefined, "5")).status).toBe(400);
    await ok(await enter({ lotId: a.id }, "4"));
    await ok(await enter({ lotId: b.id }, "5"));
    expect(await refused(await enter({ lotNumber: "C" }, "2"))).toMatchObject({
      status: 409,
      code: "LOT_UNKNOWN",
    });
    await ok(await enter({ lotNumber: "C", newLot: true }, "2"));
    await s.send(`${base}/confirm`, {});
    await s.send(`${base}/post`, {});
    expect(await stockOf(itemId, shelf)).toEqual({ A: "4", B: "5", C: "2" });
    await expectSoundBooks();
  });
});

describe("opening stock", () => {
  it("imports batches and serial numbers with their dates", async () => {
    const s = await scene();
    const batch = await s.item("B-1");
    const serial = await s.item("S-1", "serial");
    await s.bin("SHELF");
    const send = (rows: string[]) =>
      s.call(s.owner, "POST", "/stock/opening-import", {
        csv: ["item,site,location,quantity,lot,expires_on", ...rows].join("\n"),
      });
    const bad = await ok(
      await send(["B-1,MAIN,SHELF,5,,", "S-1,MAIN,SHELF,2,SN1,"]),
    );
    expect(bad.committed).toBe(false);
    expect((bad.problems as Json[]).map((problem) => problem.row)).toEqual([
      2, 3,
    ]);
    const good = await ok(
      await send([
        "B-1,MAIN,SHELF,5,L1,2030-06-30",
        "B-1,MAIN,SHELF,3,L2,",
        "S-1,MAIN,SHELF,1,SN1,",
        "S-1,MAIN,SHELF,1,SN2,",
      ]),
    );
    expect(good.committed, JSON.stringify(good)).toBe(true);
    expect(await stockOf(batch)).toEqual({ L1: "5", L2: "3" });
    expect(await stockOf(serial)).toEqual({ SN1: "1", SN2: "1" });
    expect((await lotNamed(batch, "L1")).expiresOn).toBe("2030-06-30");
  });
});

describe("documents of a work order", () => {
  it("issues and returns material by lot, and nobody makes one by hand", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    await s.receive(itemId, shelf, [{ number: "A", quantity: "5" }]);
    const a = await lotNamed(itemId, "A");
    const original = documentSource("work_order");
    const reversed: Json[] = [];
    registerDocumentSource("work_order", {
      read: { work_order: ["read"] },
      onReversed: async (_context, input) => {
        reversed.push(input);
      },
      label: async (_workspaceId, ids) =>
        new Map(ids.map((id) => [id, { number: `WO-${id}`, projectId: null }])),
    });
    try {
      const issue = (lines: PostSourceDocumentInput["lines"]) =>
        withSafePosting(
          {
            workspaceId: s.workspaceId,
            userId: s.owner.id,
            scope: "test.source",
            recordType: "test",
            recordId: "t",
            lock: async () => ({}),
          },
          (_row, context) =>
            postSourceDocument(context, {
              workspaceId: s.workspaceId,
              userId: s.owner.id,
              kind: "issue",
              siteId: s.main,
              postingDate: new Date().toISOString().slice(0, 10),
              source: { type: "work_order", id: "wo-1" },
              lines,
              postStock: true,
            }),
        );
      const posted = await issue([
        {
          itemId,
          quantity: "3",
          sourceLineId: "m1",
          lots: [{ lotId: a.id, quantity: "3" }],
        },
      ]);
      const result = ("result" in posted ? posted.result : posted) as Json;
      expect(result.lines[0]).toMatchObject({
        sourceLineId: "m1",
        itemId,
        lots: [{ lotId: a.id, quantity: "3" }],
      });
      expect(await stockOf(itemId)).toEqual({ A: "2" });

      const { documents } = await ok(
        await s.call(s.owner, "GET", "/documents?kind=issue"),
      );
      expect(documents).toHaveLength(1);
      expect(documents[0]).toMatchObject({
        kind: "issue",
        source: { number: "WO-wo-1" },
      });
      const byHand = await s.call(s.owner, "POST", "/documents", {
        kind: "issue",
        siteId: s.main,
        lines: [],
      });
      expect(byHand.status).toBe(400);

      await issue([
        {
          itemId,
          quantity: "1",
          direction: "in",
          sourceLineId: "m1",
          lots: [{ lotId: a.id, quantity: "1" }],
        },
      ]);
      expect(await stockOf(itemId)).toEqual({ A: "3" });
      for (const [key, status] of [
        ["issue-slip", 200],
        ["receipt", 404],
      ] as const) {
        const pdf = await s.app.request(
          `/api/workspace/${s.workspaceId}/records/inventory_document/${result.documentId}/pdf/${key}`,
        );
        expect(pdf.status, key).toBe(status);
      }
      // Whether an issue may still be undone is up to its order, which hears
      // which line it was; this one lets it.
      await s.send(`/documents/${result.documentId}/void`, { reason: "Oops" });
      expect(await stockOf(itemId)).toEqual({ A: "6" });
      expect(reversed[0]?.lines[0]).toMatchObject({ sourceLineId: "m1" });
      expect(reversed[0]?.lines[0].lineId).toBe(result.lines[0].id);
    } finally {
      if (original) registerDocumentSource("work_order", original);
    }
  });
});

describe("settings and choosing", () => {
  it("lists what to take first, and hides quantities from people who may not see stock", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const shelf = await s.bin("SHELF");
    await s.receive(itemId, shelf, [
      { number: "LATE", quantity: "5", expiresOn: "2039-01-01" },
      { number: "NONE", quantity: "5" },
      { number: "SOON", quantity: "5", expiresOn: "2031-01-01" },
      { number: "GONE", quantity: "5", expiresOn: "2020-01-01" },
    ]);
    const path = `/items/${itemId}/lots`;
    const list = await ok(await s.lots(s.owner, "GET", path));
    expect(
      (list.lots as Json[]).map((lot) => [lot.number, lot.usable, lot.onHand]),
    ).toEqual([
      ["GONE", false, "5"],
      ["SOON", true, "5"],
      ["LATE", true, "5"],
      ["NONE", true, "5"],
    ]);
    const found = await ok(await s.lots(s.viewer, "GET", `${path}?q=soo`));
    expect(found.lots).toHaveLength(1);

    expect([403, 404]).toContain((await s.lots(s.guest, "GET", path)).status);
    const stranger = await scene();
    expect([403, 404]).toContain(
      (await s.lots(stranger.owner, "GET", path)).status,
    );
    expect((await stranger.lots(stranger.owner, "GET", path)).status).toBe(404);
    const off = await scene(["items", "inventory"]);
    const answer = await refused(await off.lots(off.owner, "GET", "/settings"));
    expect(answer).toMatchObject({ status: 403, code: "APP_DISABLED" });
  });

  it("lets the right people change settings, and never shows a hidden project", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    for (const person of [s.viewer, s.member]) {
      expect(
        (
          await s.lots(person, "PATCH", "/settings", {
            expiredPolicy: "warn",
          })
        ).status,
      ).toBe(403);
    }
    expect(
      (
        await s.lots(s.viewer, "PATCH", `/items/${itemId}/settings`, {
          ownNumbers: true,
        })
      ).status,
    ).toBe(403);
    expect((await s.lots(s.viewer, "GET", "/settings")).status).toBe(200);

    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const other = await scene();
    const { project: foreign } = await createProjectFixture({
      workspaceId: other.workspaceId,
    });
    const set = (recallProjectId: string) =>
      s.lots(s.owner, "PATCH", "/settings", {
        recallProjectId,
        nearExpiryDays: 14,
      });
    expect((await set(foreign.id)).status).toBe(404);
    const saved = await ok(await set(project.id));
    expect(saved).toMatchObject({
      nearExpiryDays: 14,
      recallProject: { id: project.id },
      hiddenRecallProject: false,
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    await db
      .delete(projectMemberTable)
      .where(eq(projectMemberTable.projectId, project.id));
    const seen = await ok(await s.lots(s.member, "GET", "/settings"));
    expect(seen).toMatchObject({
      recallProject: null,
      hiddenRecallProject: true,
    });

    await settleAuditWrites();
    const [entry] = await db
      .select()
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.workspaceId, s.workspaceId),
          eq(auditLogTable.action, "lot.settings_changed"),
        ),
      );
    expect(entry?.metadata).toEqual({
      changed: expect.arrayContaining(["nearExpiryDays", "recallProjectId"]),
    });
    expect(
      await db
        .select()
        .from(lotSettingsTable)
        .where(eq(lotSettingsTable.workspaceId, s.workspaceId)),
    ).toHaveLength(1);
  });

  it("numbers one item's batches by its own sequence, also on its next revision", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const path = `/items/${itemId}/settings`;
    const on = await ok(
      await s.lots(s.owner, "PATCH", path, { ownNumbers: true }),
    );
    expect(on.numbering).toMatchObject({ prefix: "B-1-", next: 1 });
    await ok(
      await s.lots(s.owner, "PATCH", path, {
        numbering: { prefix: "X", padding: 3, next: 7 },
      }),
    );
    await s.receive(itemId, null, [{ quantity: "1" }, { quantity: "1" }]);
    expect(Object.keys(await stockOf(itemId)).sort()).toEqual(["X007", "X008"]);
    expect(
      (
        await s.lots(s.owner, "PATCH", path, {
          numbering: { next: 2 },
        })
      ).status,
    ).toBe(409);

    await ok(
      await s.lots(s.owner, "PUT", `/items/${itemId}/properties`, {
        properties: [
          { label: "Grade", type: "select", options: ["A", "B"] },
          { label: "Weight", type: "number" },
        ],
      }),
    );
    const revision = await ok(
      await s.at(s.owner, "POST", `/items/item/${itemId}/revisions`, {}),
    );
    const next = await ok(
      await s.lots(
        s.owner,
        "GET",
        `/items/${revision.item?.id ?? revision.id}/settings`,
      ),
    );
    expect(next.ownNumbers).toBe(true);
    expect(next.properties.map((row: Json) => row.label)).toEqual([
      "Grade",
      "Weight",
    ]);
    const keys = await db
      .select({ key: numberSequenceTable.key })
      .from(numberSequenceTable)
      .where(eq(numberSequenceTable.workspaceId, s.workspaceId));
    expect(keys.filter((row) => row.key.startsWith("lot_item_"))).toHaveLength(
      2,
    );
  });

  it("warns before a used property goes, and keeps its type", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const path = `/items/${itemId}/properties`;
    const save = (properties: Json[], acknowledgedWarnings: string[] = []) =>
      s.lots(s.owner, "PUT", path, { properties, acknowledgedWarnings });
    const { properties } = await ok(
      await save([{ label: "Heat", type: "text" }]),
    );
    const heat = properties[0] as Json;
    expect(
      (
        await save([
          { label: "Heat", type: "text" },
          { label: "heat", type: "text" },
        ])
      ).status,
    ).toBe(400);
    expect((await save([{ label: "Grade", type: "select" }])).status).toBe(400);
    await s.receive(itemId, null, [
      { number: "A", quantity: "1", properties: { [heat.id]: "H1" } },
    ]);
    expect(
      await refused(
        await save([{ id: heat.id, label: "Heat", type: "number" }]),
      ),
    ).toMatchObject({ status: 422, codes: ["lot_property_type"] });
    expect(await refused(await save([]))).toMatchObject({
      status: 409,
      codes: ["lot_property_used"],
    });
    await ok(await save([], ["lot_property_used"]));
  });
});

describe("turning tracking and the app on and off", () => {
  it("offers batch and serial only while Lots is on, and not once stock is there", async () => {
    const off = await scene(["items", "inventory"]);
    const plain = await off.item("P-1", "quantity");
    const change = (s: Scene, itemId: string, tracking: string) =>
      s.at(s.owner, "PATCH", `/items/item/${itemId}`, { tracking });
    expect((await change(off, plain, "batch")).status).toBe(400);

    const s = await scene();
    const itemId = await s.item("P-1", "quantity");
    await ok(await change(s, itemId, "batch"));
    await s.receive(itemId, null, [{ number: "A", quantity: "1" }]);
    expect(await refused(await change(s, itemId, "quantity"))).toMatchObject({
      status: 422,
    });
  });

  it("can't be turned off while tracked stock is there", async () => {
    const s = await scene();
    const itemId = await s.item("B-1");
    const receipt = await s.receive(itemId, null, [
      { number: "A", quantity: "1" },
    ]);
    const turnOff = () =>
      s.at(s.owner, "PUT", `/workspace/${s.workspaceId}/apps/lots`, {
        enabled: false,
      });
    const blocked = await turnOff();
    expect(blocked.status).toBeGreaterThanOrEqual(409);
    await s.send(`/documents/${receipt.id}/void`, { reason: "Test" });
    const done = await turnOff();
    expect(done.status, await done.clone().text()).toBeLessThan(300);

    // Without the app the item can't be received by accident.
    const draft = await s.call(s.owner, "POST", "/documents", {
      kind: "receipt",
      siteId: s.main,
      lines: [{ itemId, quantity: "1" }],
    });
    if (draft.status < 300) {
      const answer = await s.post((await draft.json()) as Json);
      expect(answer.status).toBe(422);
    } else {
      expect(draft.status).toBeGreaterThanOrEqual(400);
    }
  });
});

describe("documents of sales orders, service jobs and returns", () => {
  type Source = PostSourceDocumentInput["source"]["type"];

  /** The scene with a stand-in for the records that own the documents. */
  async function withSource(run: (s: Scene, post: Poster) => Promise<void>) {
    const s = await scene();
    const types: Source[] = ["sales_order", "service_return", "service_job"];
    const originals = types.map((type) => documentSource(type));
    for (const type of types) {
      registerDocumentSource(type, {
        read: { stock: ["read"] },
        onReversed: async () => {},
        label: async (_workspaceId, ids) =>
          new Map(ids.map((id) => [id, { number: id, projectId: null }])),
      });
    }
    const poster: Poster = (type, kind, lines, extra = {}) =>
      withSafePosting(
        {
          workspaceId: s.workspaceId,
          userId: s.owner.id,
          scope: "test.source",
          recordType: "test",
          recordId: "t",
          lock: async () => ({}),
        },
        (_row, context) =>
          postSourceDocument(context, {
            workspaceId: s.workspaceId,
            userId: s.owner.id,
            kind,
            siteId: s.main,
            postingDate: new Date().toISOString().slice(0, 10),
            source: { type, id: "doc-1" },
            partnerName: "Northwind",
            lines,
            postStock: true,
            ...extra,
          }),
      ).then((posted) => posted.result);
    try {
      await run(s, poster);
    } finally {
      for (const [index, type] of types.entries()) {
        const original = originals[index];
        if (original) registerDocumentSource(type, original);
      }
    }
  }
  type Poster = (
    type: Source,
    kind: PostSourceDocumentInput["kind"],
    lines: PostSourceDocumentInput["lines"],
    extra?: Partial<PostSourceDocumentInput>,
  ) => Promise<{ documentId: string; number: string; lines: Json[] }>;

  const codes = async (run: Promise<unknown>) => {
    const error = await run.then(
      () => null,
      (reason: unknown) => reason,
    );
    if (!(error instanceof HTTPException)) throw error ?? new Error("posted");
    return refused(error.getResponse());
  };

  it("ships an order's lots to the customer, never a lot that is held", async () => {
    await withSource(async (s, post) => {
      const itemId = await s.item("S-1", "serial");
      const shelf = await s.bin("SHELF");
      await s.receive(itemId, shelf, [
        { number: "SN1", quantity: "1" },
        { number: "SN2", quantity: "1" },
      ]);
      const one = await lotNamed(itemId, "SN1");
      const two = await lotNamed(itemId, "SN2");
      await db
        .update(lotTable)
        .set({ status: "rejected" })
        .where(eq(lotTable.id, two.id));
      const line = (lotId: string) => ({
        itemId,
        quantity: "1",
        binId: shelf,
        sourceLineId: "l1",
        lots: [{ lotId, quantity: "1" }],
        limit: { ordered: "1", alreadyPosted: "0" },
      });
      // Only a return to the supplier may take unfit goods out.
      expect(
        (await codes(post("sales_order", "shipment", [line(two.id)]))).status,
      ).toBe(422);
      expect(
        await codes(
          post("sales_order", "shipment", [line(one.id), line(two.id)]),
        ),
      ).toMatchObject({ status: 422 });
      const shipped = await post("sales_order", "shipment", [line(one.id)]);
      expect(shipped.lines[0]?.lots).toEqual([
        { lotId: one.id, quantity: "1" },
      ]);
      const document = await ok(
        await s.call(s.owner, "GET", `/documents/${shipped.documentId}`),
      );
      expect(document).toMatchObject({
        kind: "shipment",
        purpose: "customer",
        partnerName: "Northwind",
        source: { type: "sales_order", id: "doc-1", number: "doc-1" },
      });
      const listed = await ok(
        await s.call(s.owner, "GET", "/documents?sourceType=sales_order"),
      );
      expect(listed.documents).toHaveLength(1);
      expect(await stockOf(itemId)).toEqual({ SN2: "1" });
      await s.send(`/documents/${shipped.documentId}/void`, {
        reason: "Wrong customer",
      });
      expect(await stockOf(itemId)).toEqual({ SN1: "1", SN2: "1" });
      await expectSoundBooks();
    });
  });

  it("keeps what a customer sends back on hold until its return decides", async () => {
    await withSource(async (s, post) => {
      const serial = await s.item("S-1", "serial");
      const plain = await s.item("Q-1", "quantity");
      const shelf = await s.bin("SHELF");
      await s.receive(serial, shelf, [{ number: "SN1", quantity: "1" }]);
      const unit = await lotNamed(serial, "SN1");
      await post("sales_order", "shipment", [
        {
          itemId: serial,
          quantity: "1",
          binId: shelf,
          sourceLineId: "l1",
          lots: [{ lotId: unit.id, quantity: "1" }],
        },
      ]);
      const back = (binId: string | null = null) => [
        {
          itemId: serial,
          quantity: "1",
          binId,
          sourceLineId: "r1",
          lots: [{ number: "SN1", quantity: "1" }],
        },
        { itemId: plain, quantity: "3", binId, sourceLineId: "r2" },
      ];
      // Nowhere to keep them apart yet.
      expect(
        (await codes(post("service_return", "receipt", back()))).codes,
      ).toEqual(["return_bin_missing", "return_bin_missing"]);
      expect(
        (await codes(post("service_return", "receipt", back(shelf)))).codes,
      ).toEqual(["return_bin_available"]);
      const quarantine = await s.bin("HOLD", s.main, false);
      await db.insert(inventorySiteSettingsTable).values({
        workspaceId: s.workspaceId,
        siteId: s.main,
        inspectionBinId: quarantine,
      });
      const received = await post("service_return", "receipt", back());
      expect(await stockOf(serial, quarantine)).toEqual({ SN1: "1" });
      expect(await stockOf(plain, quarantine)).toEqual({ "": "3" });
      expect(await s.available(serial)).toBe("0");
      expect(await s.available(plain)).toBe("0");
      const held = await lotNamed(serial, "SN1");
      expect(held).toMatchObject({ status: "on_hold", supplierName: null });

      const restock = await post("service_return", "transfer", [
        {
          itemId: serial,
          quantity: "1",
          binId: quarantine,
          toBinId: shelf,
          sourceLineId: "r1",
          lots: [{ lotId: unit.id, quantity: "1" }],
        },
        {
          itemId: plain,
          quantity: "1",
          binId: quarantine,
          toBinId: shelf,
          sourceLineId: "r2",
        },
      ]);
      expect((await lotNamed(serial, "SN1")).status).toBe("available");
      expect(await s.available(serial)).toBe("1");
      expect(await s.available(plain)).toBe("1");
      // The return decides as a whole: one line can't go back on its own.
      const undo = await s.call(
        s.owner,
        "POST",
        `/documents/${restock.documentId}/lines/${restock.lines[0]?.id}/undo`,
        {},
      );
      expect(undo.status).toBe(409);
      await s.send(`/documents/${restock.documentId}/void`, {
        reason: "Not fit after all",
      });
      expect((await lotNamed(serial, "SN1")).status).toBe("on_hold");
      expect(await s.available(serial)).toBe("0");

      const scrapped = await post("service_return", "adjustment", [
        {
          itemId: plain,
          quantity: "3",
          binId: quarantine,
          sourceLineId: "r2",
          note: "Broken beyond repair",
        },
      ]);
      expect(await stockOf(plain)).toEqual({});
      await s.send(`/documents/${scrapped.documentId}/void`, {
        reason: "Wrong box",
      });
      // Sending the repaired piece back frees it as well.
      const returned = await post("service_return", "shipment", [
        {
          itemId: serial,
          quantity: "1",
          binId: quarantine,
          sourceLineId: "r1",
          lots: [{ lotId: unit.id, quantity: "1" }],
        },
      ]);
      expect(await stockOf(serial)).toEqual({});
      await s.send(`/documents/${returned.documentId}/void`, { reason: "No" });
      await s.send(`/documents/${received.documentId}/void`, { reason: "No" });
      expect(await stockOf(serial)).toEqual({});
      expect((await lotNamed(serial, "SN1")).status).toBe("available");
      await expectSoundBooks();
    });
  });

  it("issues the parts of a service job and brings one back", async () => {
    await withSource(async (s, post) => {
      const itemId = await s.item("B-1");
      const shelf = await s.bin("SHELF");
      await s.receive(itemId, shelf, [{ number: "A", quantity: "5" }]);
      const a = await lotNamed(itemId, "A");
      const line = (quantity: string, direction: "in" | "out") => ({
        itemId,
        quantity,
        direction,
        sourceLineId: "p1",
        lots: [{ lotId: a.id, quantity }],
      });
      await post("service_job", "issue", [line("2", "out")]);
      await post("service_job", "issue", [line("1", "in")]);
      expect(await stockOf(itemId)).toEqual({ A: "4" });
      expect(
        (await codes(post("service_job", "issue", [line("9", "out")]))).status,
      ).toBe(422);
      await expectSoundBooks();
    });
  });
});
