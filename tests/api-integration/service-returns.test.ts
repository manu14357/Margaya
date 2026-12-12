import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  inventorySiteSettingsTable,
  serviceJobTable,
  serviceReturnTable,
  taskTable,
} from "../../apps/api/src/database/schema";
import { type UnitScene, unitScene } from "./helpers/customer-units";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import type { Json, User } from "./helpers/purchasing";

// Goods a customer sends back, through the HTTP API: authorized with a
// number, received on hold or straight into repair, decided line by line,
// closed; with and without stock, and everything taken back again.

beforeEach(async () => {
  await resetTestDatabase();
});

const steps = (s: UnitScene, id: string) => {
  const one = `${s.returns}/${id}`;
  const act = (path: string, body: Json = {}, as: User = s.owner) =>
    s.request(as, "POST", `${one}/${path}`, body);
  const done = async (path: string, body: Json = {}, as: User = s.owner) => {
    const res = await act(path, body, as);
    expect(res.status, res.text).toBe(200);
    return res.json;
  };
  return { one, act, done, get: () => s.ok(s.owner, "GET", one) };
};

/** A return of one unit and three loose parts, authorized. */
async function authorized(s: UnitScene, extra: Json = {}) {
  const unit = await s.unit({
    customerId: s.acme,
    name: "Pump",
    serialNumber: "SN-1",
  });
  const draft = await s.newReturn({
    customerId: s.acme,
    reference: "THEIR-7",
    internalNotes: "INTERNAL-RETURN-NOTE",
    lines: [
      { unitId: unit.id, reason: "Leaks" },
      { description: "Seal", quantity: "3" },
    ],
    ...extra,
  });
  const r = steps(s, draft.id);
  const row = await r.done("authorize");
  const [pump, seal] = row.lines as Json[];
  return { unit, row, r, pump: pump?.id as string, seal: seal?.id as string };
}

describe("without stock", () => {
  it("goes from a draft to closed", async () => {
    const s = await unitScene({ sales: false });
    const { unit, row, r, pump, seal } = await authorized(s);
    expect(row).toMatchObject({
      status: "authorized",
      customer: { name: "Acme" },
      reference: "THEIR-7",
      inventoryOn: false,
    });
    expect(row.number).toMatch(/\d/);
    expect(row.lines[0]).toMatchObject({
      description: "Pump",
      serialNumber: "SN-1",
      quantity: "1",
    });

    const some = await r.done("receive", {
      lines: [
        { lineId: pump, quantity: "1" },
        { lineId: seal, quantity: "2" },
      ],
    });
    expect(some).toMatchObject({ status: "received", waitingForDecision: 2 });
    expect(some.lines[0].unit.status).toBe("at_depot");
    expect(some.allowedActions).toContain("receive");
    expect(some.allowedActions).not.toContain("close");
    expect((await r.act("close")).status).toBe(422);

    const over = await r.act("receive", {
      lines: [{ lineId: seal, quantity: "2" }],
    });
    expect(over.status).toBe(422);
    expect(s.codes(over)).toEqual(["return_over_authorized"]);

    await r.done(`lines/${pump}/decide`, {
      disposition: "replace",
      note: "SO-12",
    });
    expect(
      (await r.act(`lines/${pump}/decide`, { disposition: "scrap" })).status,
    ).toBe(409);
    const decided = await r.done(`lines/${seal}/decide`, {
      disposition: "scrap",
    });
    expect(decided.lines[0]).toMatchObject({
      disposition: "replace",
      dispositionNote: "SO-12",
    });
    const closed = await r.done("close");
    expect(closed.status).toBe("closed");
    expect((await s.ok(s.owner, "GET", `${s.units}/${unit.id}`)).status).toBe(
      "returned",
    );
    expect((await r.done("reopen")).status).toBe("received");
    // Newest first. Receiving books the goods, then moves the status, in
    // one transaction; the entries keep that order.
    expect(await s.history("service_return", row.id)).toEqual([
      "status_changed",
      "status_changed",
      "line_decided",
      "line_decided",
      "status_changed",
      "goods_received",
      "status_changed",
      "created",
    ]);
  });

  it("sends a unit to repair at once and back to the customer", async () => {
    const s = await unitScene();
    const { unit, r, pump } = await authorized(s);
    const got = await r.done("receive", {
      lines: [{ lineId: pump, quantity: "1", to: "repair" }],
    });
    expect(got.lines[0]).toMatchObject({
      disposition: "repair",
      job: { status: expect.any(String) },
    });
    expect(got.lines[0].allowedActions).toEqual(["send_back", "undo_decision"]);
    const [job] = await db.select().from(serviceJobTable);
    expect(job).toMatchObject({ unitId: unit.id, customerId: s.acme });
    const [task] = await db.select().from(taskTable);
    expect(task?.projectId).toBe(s.projectId);
    // An open repair holds the decision.
    expect((await r.act(`lines/${pump}/undo-decision`)).status).toBe(409);
    const sent = await r.done(`lines/${pump}/send-back`, {
      carrier: "DHL",
      trackingNumber: "T-1",
    });
    expect(sent.lines[0].unit.status).toBe("in_service");
    expect((await r.act(`lines/${pump}/send-back`)).status).toBe(409);
    expect((await r.done("close")).status).toBe("closed");
  });

  it("changes only while it may", async () => {
    const s = await unitScene();
    const { r, unit } = await authorized(s);
    const edit = (body: Json) => s.request(s.owner, "PATCH", r.one, body);
    expect((await edit({ reference: "X" })).json.reference).toBe("X");
    expect((await edit({ lines: [] })).status).toBe(409);
    expect((await s.request(s.owner, "DELETE", r.one)).status).toBe(409);
    await r.done("revise");
    const changed = await edit({
      lines: [{ unitId: unit.id, reason: "Hums" }],
    });
    expect(changed.json.lines).toHaveLength(1);
    await edit({ lines: [] });
    expect((await r.act("authorize")).status).toBe(422);
    expect((await s.request(s.owner, "DELETE", r.one)).status).toBe(200);
  });

  it("is cancelled with a reason before anything came in", async () => {
    const s = await unitScene();
    const { r, pump } = await authorized(s);
    expect((await r.act("cancel", { reason: "" })).status).toBe(400);
    await r.done("receive", { lines: [{ lineId: pump, quantity: "1" }] });
    expect((await r.act("cancel", { reason: "No" })).status).toBe(409);
    const other = await s.newReturn({
      customerId: s.bolt,
      lines: [{ description: "Fan" }],
    });
    const cancelled = await steps(s, other.id).done("cancel", {
      reason: "Found the fault",
    });
    expect(cancelled).toMatchObject({
      status: "cancelled",
      cancelReason: "Found the fault",
    });
    const list = (query: string) =>
      s.ok(s.viewer, "GET", `${s.returns}${query}`);
    expect((await list("?status=open")).returns).toHaveLength(1);
    expect((await list("?status=cancelled")).returns).toHaveLength(1);
    expect((await list("?q=SN-1")).returns).toHaveLength(1);
    expect((await list("?q=their-7")).returns).toHaveLength(1);
    expect((await list(`?customerId=${s.bolt}`)).returns).toHaveLength(1);
  });

  it("keeps one open return per unit, also for two people at once", async () => {
    const s = await unitScene();
    const unit = await s.unit({ customerId: s.acme, name: "Pump" });
    const body = { customerId: s.acme, lines: [{ unitId: unit.id }] };
    const one = await s.newReturn(body);
    const two = await s.request(s.owner, "POST", s.returns, body);
    const ids = [one.id, two.json.id].filter(Boolean);
    const results = await Promise.all(
      ids.map((id) => steps(s, id).act("authorize")),
    );
    expect(results.filter((res) => res.status === 200)).toHaveLength(1);
    // A unit of another customer is refused at once.
    const wrong = await s.request(s.owner, "POST", s.returns, {
      customerId: s.bolt,
      lines: [{ unitId: unit.id }],
    });
    expect(wrong.status).toBe(400);
  });

  it("stops and warns about the customer", async () => {
    const s = await unitScene();
    const set = (status: "on_hold" | "inactive") =>
      db
        .update(customerTable)
        .set({ status })
        .where(eq(customerTable.id, s.acme));
    const body = { customerId: s.acme, lines: [{ description: "Fan" }] };
    await set("on_hold");
    const warned = await s.request(s.owner, "POST", s.returns, body);
    expect(warned.status).toBe(409);
    expect(s.codes(warned)).toEqual(["customer_on_hold"]);
    const made = await s.newReturn({
      ...body,
      acknowledgedWarnings: ["customer_on_hold"],
    });
    const stopped = await steps(s, made.id).act("authorize");
    expect(stopped.status).toBe(422);
    await set("inactive");
    expect((await s.request(s.owner, "POST", s.returns, body)).status).toBe(
      422,
    );
  });

  it("asks for the right, the app and the workspace", async () => {
    const s = await unitScene();
    const { r, pump, row } = await authorized(s);
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    expect((await s.request(s.viewer, "GET", r.one)).status).toBe(200);
    expect((await r.act("revise", {}, s.viewer)).status).toBe(403);
    // A guest sees projects only; the module is not there for them.
    expect((await s.request(guest, "GET", r.one)).status).toBe(404);
    expect((await s.request(s.stranger, "GET", r.one)).status).toBe(403);
    expect((await s.request(null, "GET", r.one)).status).toBe(401);
    // Whoever may change returns but may not make jobs sends none to repair.
    const clerk = await s.role("returns-clerk", {
      service_return: ["read", "create", "update"],
      service_unit: ["read"],
      customer: ["read"],
    });
    const repair = await r.act(
      "receive",
      { lines: [{ lineId: pump, quantity: "1", to: "repair" }] },
      clerk,
    );
    expect(repair.status).toBe(403);
    const held = await r.act(
      "receive",
      { lines: [{ lineId: pump, quantity: "1" }] },
      clerk,
    );
    expect(held.status, held.text).toBe(200);
    expect(
      (await r.act(`lines/${pump}/decide`, { disposition: "repair" }, clerk))
        .status,
    ).toBe(403);
    // The slip names the customer's own number and no internal note.
    const slip = await s.request(
      s.viewer,
      "GET",
      `/workspace/${s.workspaceId}/records/service_return/${row.id}/pdf/return-slip`,
    );
    expect(slip.status, slip.text.slice(0, 300)).toBe(200);
    expect(slip.text.startsWith("%PDF")).toBe(true);
    await s.appOff("service");
    const off = await s.request(s.owner, "GET", r.one);
    expect(off.status).toBe(403);
    expect(off.text).toContain("APP_DISABLED");
  });
});

describe("with stock", () => {
  async function stocked(tracking: "quantity" | "serial" = "quantity") {
    const s = await unitScene({ stock: true });
    const itemId = await s.item("VALVE", tracking);
    const draft = await s.newReturn({
      customerId: s.acme,
      siteId: s.siteId,
      lines: [
        tracking === "serial"
          ? { itemId, serialNumber: "V-1", reason: "Cracked" }
          : { itemId, quantity: "5", reason: "Cracked" },
      ],
    });
    const r = steps(s, draft.id);
    const row = await r.done("authorize");
    return { ...s, itemId, r, lineId: row.lines[0].id as string };
  }

  it("holds what came in, then puts it back for sale or scraps it", async () => {
    const s = await stocked();
    const receive = (binId?: string, quantity = "5") =>
      s.r.act("receive", {
        lines: [{ lineId: s.lineId, quantity, ...(binId ? { binId } : {}) }],
      });
    const noBin = await receive();
    expect(noBin.status).toBe(422);
    expect(s.codes(noBin)).toEqual(["return_bin_missing"]);
    const open = await receive(s.shelf);
    expect(s.codes(open)).toEqual(["return_bin_available"]);
    await db.insert(inventorySiteSettingsTable).values({
      workspaceId: s.workspaceId,
      siteId: s.siteId,
      inspectionBinId: s.bay,
    });
    const got = await receive();
    expect(got.status, got.text).toBe(200);
    expect(got.json.lines[0]).toMatchObject({
      onHold: "5",
      receivedQuantity: "5",
      goodsChoices: ["stock", "scrap", "customer"],
    });
    expect(await s.inBin(s.itemId, s.bay)).toBe(5);
    // Only what the stock rights let the caller finish is offered.
    const mover = await s.role("returns-mover", {
      service_return: ["read", "update"],
      stock: ["read", "move"],
    });
    const asMover = await s.ok(mover, "GET", s.r.one);
    expect(asMover.lines[0]).toMatchObject({
      allowedActions: ["decide"],
      goodsChoices: ["stock", "customer"],
    });
    const clerk = await s.role("returns-desk", {
      service_return: ["read", "update"],
    });
    expect((await s.ok(clerk, "GET", s.r.one)).lines[0].allowedActions).toEqual(
      [],
    );
    // A credit note still has to say where the goods go.
    const decide = (body: Json) => s.r.act(`lines/${s.lineId}/decide`, body);
    expect((await decide({ disposition: "credit" })).status).toBe(400);
    const kept = await decide({ disposition: "restock", binId: s.shelf });
    expect(kept.status, kept.text).toBe(200);
    expect(kept.json.lines[0].onHold).toBe("0");
    expect(await s.inBin(s.itemId, s.bay)).toBe(0);
    expect(await s.inBin(s.itemId, s.shelf)).toBe(5);

    // Moved goods come back by voiding the document, not by a click.
    expect((await s.r.act(`lines/${s.lineId}/undo-decision`)).status).toBe(409);
    const transfer = kept.json.documents.find(
      (document: Json) => document.kind === "transfer",
    );
    const voided = await s.voidDocument(transfer.id);
    expect(voided.status, voided.text).toBeLessThan(300);
    const again = await s.r.get();
    expect(again.lines[0]).toMatchObject({ disposition: null, onHold: "5" });
    const scrapped = await decide({ disposition: "credit", goods: "scrap" });
    expect(scrapped.status, scrapped.text).toBe(200);
    expect(await s.inBin(s.itemId, s.bay)).toBe(0);
    expect((await s.r.done("close")).status).toBe("closed");
    // Nothing is taken back from under a closed return.
    const receipt = scrapped.json.documents.find(
      (document: Json) => document.kind === "receipt",
    );
    expect((await s.voidDocument(receipt.id)).status).toBeGreaterThanOrEqual(
      400,
    );
  });

  it("takes a receipt back, and the return waits again", async () => {
    const s = await stocked();
    const got = await s.r.done("receive", {
      lines: [{ lineId: s.lineId, quantity: "2", binId: s.bay }],
    });
    const voided = await s.voidDocument(got.documents[0].id);
    expect(voided.status, voided.text).toBeLessThan(300);
    const after = await s.r.get();
    expect(after).toMatchObject({ status: "authorized", receivedAt: null });
    expect(after.lines[0]).toMatchObject({
      receivedQuantity: "0",
      onHold: "0",
    });
    expect(await s.inBin(s.itemId, s.bay)).toBe(0);
  });

  it("follows a serial number from the shipment back into stock", async () => {
    const s = await unitScene({ stock: true });
    const pump = await s.item("PUMP", "serial");
    await s.stockUp(pump, "1", ["SN-9"]);
    const order = await s.newOrder(s.acme, [
      { itemId: pump, description: "Pump", quantity: "1", unitPrice: "100" },
    ]);
    await s.ok(
      s.owner,
      "POST",
      `/sales/${s.workspaceId}/orders/${order.id}/ship`,
      {
        siteId: s.siteId,
        lines: [
          {
            lineId: order.lineIds[0],
            quantity: "1",
            binId: s.shelf,
            lots: [{ number: "SN-9", quantity: "1" }],
          },
        ],
      },
    );
    const [unit] = (await s.ok(s.owner, "GET", s.units)).units as Json[];
    const draft = await s.newReturn({
      customerId: s.acme,
      orderId: order.id,
      siteId: s.siteId,
      lines: [{ unitId: unit?.id, reason: "Wrong voltage" }],
    });
    const r = steps(s, draft.id);
    await r.done("authorize");
    const lineId = draft.lines[0].id;
    const got = await r.done("receive", {
      lines: [{ lineId, quantity: "1", binId: s.bay }],
    });
    expect(got.lines[0]).toMatchObject({ onHold: "1" });
    const lot = async () =>
      (await s.ok(s.owner, "GET", `/lots/${s.workspaceId}/lots?view=all`))
        .lots[0];
    expect((await lot()).status).toBe("on_hold");
    const back = await r.done(`lines/${lineId}/decide`, {
      disposition: "restock",
      binId: s.shelf,
    });
    expect(back.lines[0].unit.status).toBe("returned");
    expect((await lot()).status).toBe("available");
    expect(await s.inBin(pump, s.shelf)).toBe(1);
    const page = await s.ok(s.owner, "GET", `${s.units}/${unit?.id}`);
    expect(page.shipments).toHaveLength(2);
  });

  it("returns no more than the order shipped", async () => {
    const s = await unitScene();
    const itemId = await s.item("VALVE");
    const order = await s.newOrder(s.acme, [
      { itemId, quantity: "10", unitPrice: "1", shipped: "4" },
    ]);
    const draft = await s.newReturn({
      customerId: s.acme,
      orderId: order.id,
      lines: [{ itemId, quantity: "5" }],
    });
    const res = await steps(s, draft.id).act("authorize");
    expect(res.status).toBe(422);
    expect(s.codes(res)).toEqual(["return_over_shipped"]);
  });

  it("books goods for repair on paper only: they stay the customer's", async () => {
    const s = await stocked();
    const got = await s.r.done("receive", {
      lines: [{ lineId: s.lineId, quantity: "5", to: "repair" }],
    });
    expect(got.lines[0]).toMatchObject({ disposition: "repair", onHold: "0" });
    expect(await s.inBin(s.itemId, s.bay)).toBe(0);
    expect(await s.inBin(s.itemId, s.shelf)).toBe(0);
  });

  it("books two receipts at once only once", async () => {
    const s = await stocked();
    const body = {
      lines: [{ lineId: s.lineId, quantity: "5", binId: s.bay }],
      idempotencyKey: "receive-once-1",
    };
    const same = await Promise.all([
      s.r.act("receive", body),
      s.r.act("receive", body),
    ]);
    expect(same.map((res) => res.status)).toEqual([200, 200]);
    expect(await s.inBin(s.itemId, s.bay)).toBe(5);
    const other = await s.r.act("receive", {
      lines: [{ lineId: s.lineId, quantity: "1", binId: s.bay }],
    });
    expect(other.status).toBe(422);
    const [row] = await db.select().from(serviceReturnTable);
    expect(row?.status).toBe("received");
  });
});
