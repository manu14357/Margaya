import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db, { schema } from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  auditLogTable,
  inventoryBalanceTable,
  inventoryDocumentTable,
  inventoryItemSettingsTable,
  inventoryLedgerTable,
  inventoryLocationTable,
  inventorySettingsTable,
  inventorySiteSettingsTable,
  itemTable,
  notificationTable,
  recordEventTable,
  registerItemTable,
  siteTable,
  unitConversionTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { repairBalances } from "../../apps/api/src/inventory/balances";
import { postApproved } from "../../apps/api/src/inventory-document/approval";
import { checkBalancesOnce } from "../../apps/api/src/inventory-document/jobs";
import {
  postSourceDocument,
  registerDocumentSource,
} from "../../apps/api/src/inventory-document/post-source";
import { documentSource } from "../../apps/api/src/inventory-document/sources";
import { inTransitQuantities } from "../../apps/api/src/inventory-document/transfer";
import { utcDateOf } from "../../apps/api/src/utils/calendar-date";
import { withSafePosting } from "../../apps/api/src/utils/posting";
import { addDecimal } from "../../packages/apps/src";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";

// Stock documents through the real routes: who may do what, one posting per
// document, voids and corrections that write exact opposites and refuse once
// the stock has moved on, transfers that never lose stock on the way,
// approvals, the inspection hold and postings for another record.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene({ appOn = true, quality = false } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const member = await addWorkspaceMember(workspaceId, "member");
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const guest = await addWorkspaceMember(workspaceId, "guest");
  for (const appKey of [
    ...(appOn ? ["inventory"] : []),
    ...(quality ? ["quality"] : []),
  ]) {
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
  }
  const [each] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const [box] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "BOX", name: "Box", dimension: "count" })
    .returning();
  await db.insert(unitConversionTable).values({
    workspaceId,
    fromUnitId: box?.id ?? "",
    toUnitId: each?.id ?? "",
    factor: "12",
  });
  const item = async (
    number: string,
    tracking: "none" | "quantity" | "batch" = "quantity",
  ) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: `Part ${number}`,
        unitId: each?.id ?? "",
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
  const bin = async (
    code: string,
    siteId = main,
    options: Partial<typeof inventoryLocationTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code })
      .returning();
    const id = row?.id ?? "";
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: id, workspaceId, siteId, ...options });
    return id;
  };
  const { app } = createApp();
  const call = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api/inventory/${workspaceId}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const send = async (as: User, path: string, body: unknown = {}) =>
    ok(await call(as, "POST", path, body));
  /** A posted receipt that puts `quantity` in `binId`. */
  const stock = async (
    itemId: string,
    binId: string | null,
    quantity: string,
    siteId = main,
  ) => {
    const draft = await send(owner, "/documents", {
      kind: "receipt",
      siteId,
      lines: [{ itemId, quantity, toBinId: binId }],
    });
    return send(owner, `/documents/${draft.id}/post`);
  };
  return {
    app,
    owner,
    member,
    viewer,
    guest,
    workspaceId,
    main,
    site,
    item,
    bin,
    call,
    send,
    stock,
    boxId: box?.id ?? "",
  };
}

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

/** Several requests of one person, sent at the same moment. */
async function together(
  s: Pick<Awaited<ReturnType<typeof scene>>, "app" | "workspaceId">,
  as: User,
  calls: Array<[path: string, body: Json]>,
) {
  mockAuthenticatedSession(as);
  const answers = await Promise.all(
    calls.map(([path, body]) =>
      s.app.request(`/api/inventory/${s.workspaceId}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    ),
  );
  return answers.map((answer) => answer.status).sort();
}

async function onHand(itemId: string, binId: string | null, siteId?: string) {
  const rows = await db
    .select({ onHand: inventoryBalanceTable.onHand })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.itemId, itemId),
        eq(inventoryBalanceTable.binKey, binId ?? ""),
        siteId ? eq(inventoryBalanceTable.siteId, siteId) : undefined,
      ),
    );
  return rows.reduce((sum, row) => addDecimal(sum, row.onHand), "0");
}

const ledgerOf = (documentId: string) =>
  db
    .select()
    .from(inventoryLedgerTable)
    .where(eq(inventoryLedgerTable.documentId, documentId))
    .orderBy(inventoryLedgerTable.entryNumber);

/** Every reversal names one row and is exactly its opposite. */
async function expectExactOpposites(documentId: string) {
  const rows = await ledgerOf(documentId);
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const row of rows.filter((entry) => entry.reversesId)) {
    const original = byId.get(row.reversesId ?? "");
    expect(original).toBeDefined();
    expect(addDecimal(row.quantity, original?.quantity ?? "1")).toBe("0");
    expect([row.itemId, row.siteId, row.binId, row.entryType]).toEqual([
      original?.itemId,
      original?.siteId,
      original?.binId,
      original?.entryType,
    ]);
  }
  return rows;
}

describe("numbers", () => {
  it("lets two kinds of document share a prefix", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    for (const key of ["inventory_receipt", "inventory_shipment"]) {
      mockAuthenticatedSession(s.owner);
      const changed = await s.app.request(
        `/api/workspace/${s.workspaceId}/numbering/${key}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prefix: "IN-" }),
        },
      );
      expect(changed.status, await changed.text()).toBe(200);
    }
    const receipt = await s.stock(item, a, "5");
    const shipment = await s.send(s.owner, "/documents", {
      kind: "shipment",
      siteId: s.main,
      lines: [{ itemId: item, quantity: "1", fromBinId: a }],
    });
    expect(shipment.number).toBe(receipt.number);
  });
});

describe("who may do what", () => {
  it("hides documents from guests and other workspaces, and while the app is off", async () => {
    const s = await scene();
    const stranger = await createWorkspaceMember({ role: "owner" });
    expect((await s.call(s.viewer, "GET", "/documents")).status).toBe(200);
    // A guest is not told that the route exists.
    expect((await s.call(s.guest, "GET", "/documents")).status).toBe(404);
    expect([403, 404]).toContain(
      (await s.call(stranger.user, "GET", "/documents")).status,
    );

    const off = await scene({ appOn: false });
    const answer = await refused(
      await off.call(off.owner, "GET", "/documents"),
    );
    expect(answer).toMatchObject({ status: 403 });
    expect(answer.text).toContain("APP_DISABLED");
  });

  it("never reaches a document of another workspace", async () => {
    const a = await scene();
    const b = await scene();
    const draft = await a.send(a.owner, "/documents", {
      kind: "receipt",
      siteId: a.main,
    });
    for (const [method, path] of [
      ["GET", `/documents/${draft.id}`],
      ["DELETE", `/documents/${draft.id}`],
      ["POST", `/documents/${draft.id}/post`],
      ["POST", `/documents/${draft.id}/void`],
    ] as const) {
      const response = await b.call(
        b.owner,
        method,
        path,
        method === "POST" ? { reason: "x" } : undefined,
      );
      expect(response.status, path).toBe(404);
    }
    // Nor may a document name another workspace's site, item or location.
    const theirItem = await a.item("A-1");
    const response = await b.call(b.owner, "POST", "/documents", {
      kind: "receipt",
      siteId: b.main,
      lines: [{ itemId: theirItem, quantity: "1" }],
    });
    expect(response.status).toBe(400);
    expect(
      (
        await b.call(b.owner, "POST", "/documents", {
          kind: "receipt",
          siteId: a.main,
        })
      ).status,
    ).toBe(400);
  });

  it("splits writes by role: viewers read, members move, only adjusters adjust and void", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    const receipt = { kind: "receipt", siteId: s.main };
    const adjustment = { kind: "adjustment", siteId: s.main };
    expect((await s.call(s.viewer, "POST", "/documents", receipt)).status).toBe(
      403,
    );
    expect(
      (await s.call(s.member, "POST", "/documents", adjustment)).status,
    ).toBe(403);
    const draft = await s.send(s.member, "/documents", {
      ...receipt,
      lines: [{ itemId, quantity: "5", toBinId: shelf }],
    });
    expect(
      (await s.call(s.viewer, "POST", `/documents/${draft.id}/post`, {}))
        .status,
    ).toBe(403);
    const posted = await s.send(s.member, `/documents/${draft.id}/post`);
    expect(posted.allowedActions).not.toContain("void");
    const lineId = posted.lines[0].id;
    for (const [path, body] of [
      [`/documents/${draft.id}/void`, { reason: "wrong" }],
      [
        `/documents/${draft.id}/lines/${lineId}/correct`,
        { quantity: "1", note: "n" },
      ],
      [
        "/adjustments",
        { itemId, siteId: s.main, binId: shelf, mode: "add", quantity: "1" },
      ],
    ] as const) {
      expect((await s.call(s.member, "POST", path, body)).status, path).toBe(
        403,
      );
    }
    // An adjustment somebody else made can't be posted or changed either.
    const theirs = await s.send(s.owner, "/documents", {
      ...adjustment,
      lines: [{ itemId, quantity: "1", direction: "in", toBinId: shelf }],
    });
    expect(
      (await s.call(s.member, "POST", `/documents/${theirs.id}/post`, {}))
        .status,
    ).toBe(403);
    expect(
      (
        await s.call(s.member, "PATCH", `/documents/${theirs.id}`, {
          notes: "x",
        })
      ).status,
    ).toBe(403);
    // Settings are the admin's.
    expect(
      (
        await s.call(s.member, "PATCH", "/settings", {
          defaultNegativeStock: "allow",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await s.call(s.member, "POST", "/reasons", {
          kind: "scrap",
          name: "Broken",
        })
      ).status,
    ).toBe(403);
  });
});

describe("drafts", () => {
  it("converts units, picks the usual location and stays editable until posted", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const dock = await s.bin("DOCK");
    const other = await s.site("SECOND");
    await db.insert(inventorySiteSettingsTable).values({
      siteId: s.main,
      workspaceId: s.workspaceId,
      defaultReceivingBinId: dock,
    });
    let draft = await s.send(s.member, "/documents", {
      kind: "receipt",
      siteId: s.main,
      partnerName: "Acme",
      lines: [{ itemId, quantity: "2", unitId: s.boxId }],
    });
    expect(draft.number).toBe("RC-00001");
    expect(draft.lines[0]).toMatchObject({
      quantity: "24",
      entered: { quantity: "2", unit: "BOX" },
      toBin: { code: "DOCK" },
    });
    draft = await ok(
      await s.call(
        s.member,
        "PATCH",
        `/documents/${draft.id}/lines/${draft.lines[0].id}`,
        { quantity: "3" },
      ),
    );
    expect(draft.lines[0].quantity).toBe("36");
    // Another site has another usual location: here, none.
    draft = await ok(
      await s.call(s.member, "PATCH", `/documents/${draft.id}`, {
        siteId: other,
      }),
    );
    expect(draft.lines[0].toBin).toBeNull();
    expect(
      (
        await s.call(
          s.member,
          "PATCH",
          `/documents/${draft.id}/lines/${draft.lines[0].id}`,
          { toBinId: dock },
        )
      ).status,
    ).toBe(400);
    const posted = await s.send(s.member, `/documents/${draft.id}/post`);
    expect(posted.status).toBe("posted");
    expect(await onHand(itemId, null, other)).toBe("36");
    for (const [method, path, body] of [
      ["PATCH", `/documents/${draft.id}`, { notes: "late" }],
      ["DELETE", `/documents/${draft.id}`, undefined],
      [
        "POST",
        `/documents/${draft.id}/lines`,
        { lines: [{ itemId, quantity: "1" }] },
      ],
      [
        "DELETE",
        `/documents/${draft.id}/lines/${draft.lines[0].id}`,
        undefined,
      ],
    ] as const) {
      const answer = await refused(await s.call(s.owner, method, path, body));
      expect(answer, path).toMatchObject({
        status: 409,
        code: "STATUS_CONFLICT",
      });
    }
  });

  it("deletes a draft and leaves no stock behind", async () => {
    const s = await scene();
    const draft = await s.send(s.member, "/documents", {
      kind: "shipment",
      siteId: s.main,
    });
    await ok(await s.call(s.member, "DELETE", `/documents/${draft.id}`));
    expect(
      (await s.call(s.member, "GET", `/documents/${draft.id}`)).status,
    ).toBe(404);
  });

  it("keeps a shipment's shipping method and delivery terms, editable until posted", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    await s.stock(itemId, null, "5");
    const terms = (document: Json) => ({
      shippingMethod: document.shippingMethod,
      incoterm: document.incoterm,
    });
    const draft = await s.send(s.member, "/documents", {
      kind: "shipment",
      siteId: s.main,
      shippingMethod: " Road freight ",
      incoterm: "FCA",
      lines: [{ itemId, quantity: "2" }],
    });
    expect(terms(draft)).toEqual({
      shippingMethod: "Road freight",
      incoterm: "FCA",
    });
    const url = `/documents/${draft.id}`;
    expect(
      (await s.call(s.member, "PATCH", url, { incoterm: "XYZ" })).status,
    ).toBe(400);
    // Only those who may ship change them.
    expect(
      (await s.call(s.viewer, "PATCH", url, { incoterm: "DAP" })).status,
    ).toBe(403);
    const changed = await ok(
      await s.call(s.member, "PATCH", url, {
        shippingMethod: "Sea freight",
        incoterm: "CIF",
      }),
    );
    expect(terms(changed)).toEqual({
      shippingMethod: "Sea freight",
      incoterm: "CIF",
    });
    // Left out, they stay; null clears.
    expect(
      terms(
        await ok(await s.call(s.member, "PATCH", url, { notes: "Fragile" })),
      ),
    ).toEqual({ shippingMethod: "Sea freight", incoterm: "CIF" });
    expect(
      terms(await ok(await s.call(s.member, "PATCH", url, { incoterm: null }))),
    ).toEqual({ shippingMethod: "Sea freight", incoterm: null });
    await ok(await s.call(s.member, "PATCH", url, { incoterm: "CIF" }));

    const posted = await s.send(s.member, `${url}/post`);
    expect(terms(posted)).toEqual({
      shippingMethod: "Sea freight",
      incoterm: "CIF",
    });
    const late = await refused(
      await s.call(s.owner, "PATCH", url, { incoterm: "DAP" }),
    );
    expect(late).toMatchObject({ status: 409, code: "STATUS_CONFLICT" });
    expect(terms(await ok(await s.call(s.viewer, "GET", url)))).toEqual({
      shippingMethod: "Sea freight",
      incoterm: "CIF",
    });
    const changes = await db
      .select({ changes: recordEventTable.changes })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, draft.id));
    expect(JSON.stringify(changes)).toContain("incoterm");
  });

  it("lists by kind, status, site and text, page by page", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    for (const name of ["Acme", "Bolt", "Core"]) {
      await s.send(s.member, "/documents", {
        kind: "receipt",
        siteId: s.main,
        partnerName: name,
        lines: [{ itemId, quantity: "1" }],
      });
    }
    await s.send(s.member, "/documents", { kind: "shipment", siteId: s.main });
    const list = async (query: string) =>
      ok(await s.call(s.viewer, "GET", `/documents?${query}`));
    expect((await list("kind=receipt")).documents).toHaveLength(3);
    expect((await list("q=bol")).documents).toMatchObject([
      { partnerName: "Bolt", lines: 1, firstItem: "P-1 Part P-1" },
    ]);
    expect((await list(`itemId=${itemId}&status=open`)).documents).toHaveLength(
      3,
    );
    expect((await list("status=posted")).documents).toHaveLength(0);
    const first = await list("limit=3");
    const rest = await list(`limit=3&cursor=${first.nextCursor}`);
    expect(
      new Set(
        [...first.documents, ...rest.documents].map((row: Json) => row.id),
      ).size,
    ).toBe(4);
    expect(rest.nextCursor).toBeNull();
  });
});

describe("posting", () => {
  it("posts once when two people press together", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    const draft = await s.send(s.member, "/documents", {
      kind: "receipt",
      siteId: s.main,
      lines: [{ itemId, quantity: "5", toBinId: shelf }],
    });
    mockAuthenticatedSession(s.member);
    const answers = await Promise.all(
      Array.from({ length: 4 }, () =>
        s.app.request(
          `/api/inventory/${s.workspaceId}/documents/${draft.id}/post`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
          },
        ),
      ),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([
      200, 409, 409, 409,
    ]);
    expect(await onHand(itemId, shelf)).toBe("5");
    expect(await ledgerOf(draft.id)).toHaveLength(1);
  });

  it("answers the same key with the same result and writes nothing twice", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    const floor = await s.bin("FLOOR");
    await s.stock(itemId, shelf, "10");
    const body = {
      itemId,
      siteId: s.main,
      fromBinId: shelf,
      toBinId: floor,
      quantity: "4",
      idempotencyKey: "move-key-0001",
    };
    const first = await s.send(s.member, "/moves", body);
    const again = await s.send(s.member, "/moves", body);
    expect(again).toEqual(first);
    expect(first.number).toMatch(/^TR-/);
    expect(await onHand(itemId, shelf)).toBe("6");
    expect(await onHand(itemId, floor)).toBe("4");
  });

  it("refuses an empty document, a future date, an archived site and unstocked items", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const service = await s.item("SERVICE", "none");
    const batch = await s.item("LOTTED", "batch");
    const old = await s.site("OLD");
    const post = async (body: Json, posting: Json = {}) => {
      const draft = await s.send(s.owner, "/documents", body);
      return refused(
        await s.call(s.owner, "POST", `/documents/${draft.id}/post`, posting),
      );
    };
    expect(await post({ kind: "receipt", siteId: s.main })).toMatchObject({
      status: 422,
      codes: ["document_empty"],
    });
    const lines = [{ itemId, quantity: "1" }];
    expect(
      (
        await post(
          { kind: "receipt", siteId: s.main, lines },
          { postingDate: "2999-01-01" },
        )
      ).codes,
    ).toEqual(["posting_date_future"]);
    for (const id of [service, batch]) {
      expect(
        (
          await post({
            kind: "receipt",
            siteId: s.main,
            lines: [{ itemId: id, quantity: "1" }],
          })
        ).status,
      ).toBe(422);
    }
    const draft = await s.send(s.owner, "/documents", {
      kind: "receipt",
      siteId: old,
      lines,
    });
    await db
      .update(siteTable)
      .set({ archivedAt: new Date() })
      .where(eq(siteTable.id, old));
    expect(
      (
        await refused(
          await s.call(s.owner, "POST", `/documents/${draft.id}/post`, {}),
        )
      ).codes,
    ).toEqual(["site_archived"]);
    expect(
      (
        await post({
          kind: "transfer",
          siteId: s.main,
          lines: [{ itemId, quantity: "1", fromBinId: null, toBinId: null }],
        })
      ).codes,
    ).toContain("same_bin");
  });

  it("ships below zero only where the site allows it", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    await s.stock(itemId, shelf, "2");
    const draft = await s.send(s.member, "/documents", {
      kind: "shipment",
      siteId: s.main,
      lines: [{ itemId, quantity: "3" }],
    });
    // The line took the location that holds the item.
    expect(draft.lines[0].fromBin.code).toBe("SHELF");
    const post = (body: Json = {}) =>
      s.call(s.member, "POST", `/documents/${draft.id}/post`, body);
    expect(await refused(await post())).toMatchObject({
      status: 422,
      code: "PREFLIGHT_BLOCKED",
    });
    await ok(
      await s.call(s.owner, "PATCH", `/site-settings/${s.main}`, {
        negativeStock: "warn",
      }),
    );
    const warned = await refused(await post());
    expect(warned).toMatchObject({ status: 409, code: "PREFLIGHT_WARNINGS" });
    await ok(await post({ acknowledgedWarnings: warned.codes }));
    expect(await onHand(itemId, shelf)).toBe("-1");
  });
});

describe("void and correction", () => {
  it("voids with exact opposites, once, and refuses when the stock moved on", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    const floor = await s.bin("FLOOR");
    const receipt = await s.stock(itemId, shelf, "10");
    const move = await s.send(s.member, "/moves", {
      itemId,
      siteId: s.main,
      fromBinId: shelf,
      toBinId: floor,
      quantity: "4",
    });
    const voidIt = (id: string) =>
      s.call(s.owner, "POST", `/documents/${id}/void`, { reason: "Wrong one" });
    expect((await refused(await voidIt(receipt.id))).status).toBe(422);
    expect(await onHand(itemId, shelf)).toBe("6");
    await ok(await voidIt(move.id));
    const voided = await ok(await voidIt(receipt.id));
    expect(voided).toMatchObject({
      status: "voided",
      voidReason: "Wrong one",
      allowedActions: [],
    });
    expect(await onHand(itemId, shelf)).toBe("0");
    expect(await onHand(itemId, floor)).toBe("0");
    expect(await expectExactOpposites(receipt.id)).toHaveLength(2);
    expect(await expectExactOpposites(move.id)).toHaveLength(4);
    expect(await refused(await voidIt(receipt.id))).toMatchObject({
      status: 409,
      code: "STATUS_CONFLICT",
    });
  });

  it("corrects a line down, up and to zero, and a void then takes back only what is left", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    const receipt = await s.stock(itemId, shelf, "10");
    const lineId = receipt.lines[0].id;
    const correct = (quantity: string) =>
      s.call(
        s.owner,
        "POST",
        `/documents/${receipt.id}/lines/${lineId}/correct`,
        { quantity, note: "Counted again" },
      );
    let document = await ok(await correct("7"));
    expect(document.lines[0]).toMatchObject({
      quantity: "10",
      correctedQuantity: "7",
    });
    expect(await onHand(itemId, shelf)).toBe("7");
    expect((await refused(await correct("7"))).codes).toEqual(["no_change"]);
    await ok(await correct("12"));
    expect(await onHand(itemId, shelf)).toBe("12");
    await ok(await correct("0"));
    expect(await onHand(itemId, shelf)).toBe("0");
    document = await ok(await correct("3"));
    expect(await onHand(itemId, shelf)).toBe("3");
    expect(document.lines[0].correctedQuantity).toBe("3");
    await expectExactOpposites(receipt.id);
    await ok(
      await s.call(s.owner, "POST", `/documents/${receipt.id}/void`, {
        reason: "Not ours",
      }),
    );
    expect(await onHand(itemId, shelf)).toBe("0");
    const rows = await expectExactOpposites(receipt.id);
    const total = rows.reduce((sum, row) => addDecimal(sum, row.quantity), "0");
    expect(total).toBe("0");
    expect(await repairBalances()).toBe(0);
  });

  it("refuses a correction below what is still there", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    const receipt = await s.stock(itemId, shelf, "10");
    const shipment = await s.send(s.member, "/documents", {
      kind: "shipment",
      siteId: s.main,
      lines: [{ itemId, quantity: "8" }],
    });
    await s.send(s.member, `/documents/${shipment.id}/post`);
    const path = `/documents/${receipt.id}/lines/${receipt.lines[0].id}/correct`;
    expect(
      (
        await refused(
          await s.call(s.owner, "POST", path, { quantity: "5", note: "x" }),
        )
      ).status,
    ).toBe(422);
    await ok(await s.call(s.owner, "POST", path, { quantity: "8", note: "x" }));
    expect(await onHand(itemId, shelf)).toBe("0");
  });
});

describe("transfers inside a site", () => {
  async function started() {
    const s = await scene();
    const a = await s.item("A");
    const b = await s.item("B");
    const shelf = await s.bin("SHELF");
    const floor = await s.bin("FLOOR");
    await s.stock(a, shelf, "10");
    await s.stock(b, shelf, "10");
    const draft = await s.send(s.member, "/documents", {
      kind: "transfer",
      siteId: s.main,
      lines: [
        { itemId: a, quantity: "6", toBinId: floor },
        { itemId: b, quantity: "5", toBinId: floor },
      ],
    });
    const act = (path: string, body: Json = {}) =>
      s.call(s.member, "POST", `/documents/${draft.id}${path}`, body);
    return { ...s, a, b, shelf, floor, draft, act };
  }

  it("moves line by line, in parts, takes a move back and moves the rest at once", async () => {
    const t = await started();
    const line = t.draft.lines[0].id;
    let document = await ok(
      await t.act(`/lines/${line}/pick`, { quantity: "2" }),
    );
    expect(document.status).toBe("in_transit");
    expect(document.lines).toHaveLength(3);
    expect(await onHand(t.a, t.floor)).toBe("2");
    expect((await t.act(`/lines/${line}/pick`)).status).toBe(409);
    expect(
      (await t.act(`/lines/${t.draft.lines[1].id}/pick`, { quantity: "6" }))
        .status,
    ).toBe(400);
    document = await ok(await t.act(`/lines/${line}/undo`));
    expect(document.status).toBe("in_transit");
    expect(await onHand(t.a, t.floor)).toBe("0");
    expect(await onHand(t.a, t.shelf)).toBe("10");
    document = await ok(await t.act("/post"));
    expect(document.status).toBe("posted");
    expect(await onHand(t.a, t.floor)).toBe("6");
    expect(await onHand(t.b, t.floor)).toBe("5");
    await expectExactOpposites(t.draft.id);
    await ok(
      await t.call(t.owner, "POST", `/documents/${t.draft.id}/void`, {
        reason: "Wrong list",
      }),
    );
    expect(await onHand(t.a, t.shelf)).toBe("10");
    expect(await onHand(t.b, t.shelf)).toBe("10");
    expect(await repairBalances()).toBe(0);
  });

  it("finishes with lines left out, and voids one nothing was moved on", async () => {
    const t = await started();
    const [first, second] = t.draft.lines;
    await ok(await t.act(`/lines/${first.id}/pick`));
    await ok(await t.act(`/lines/${first.id}/undo`));
    expect((await t.act("/finish")).status).toBe(409);
    await ok(await t.act(`/lines/${second.id}/pick`));
    const document = await ok(await t.act("/finish"));
    expect(document).toMatchObject({ status: "posted" });
    expect(document.lines).toHaveLength(1);
    expect(await onHand(t.a, t.shelf)).toBe("10");
    expect(await onHand(t.b, t.floor)).toBe("5");
  });

  it("moves a line once when two people pick it together", async () => {
    const t = await started();
    const path = `/api/inventory/${t.workspaceId}/documents/${t.draft.id}/lines/${t.draft.lines[0].id}/pick`;
    mockAuthenticatedSession(t.member);
    const answers = await Promise.all(
      [0, 1, 2].map(() =>
        t.app.request(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
      ),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([
      200, 409, 409,
    ]);
    expect(await onHand(t.a, t.floor)).toBe("6");
  });
});

describe("transfers between sites", () => {
  async function shipped() {
    const s = await scene();
    const itemId = await s.item("P-1");
    const second = await s.site("SECOND");
    const shelf = await s.bin("SHELF");
    const dock = await s.bin("DOCK", second);
    await s.stock(itemId, shelf, "10");
    const draft = await s.send(s.member, "/documents", {
      kind: "transfer",
      siteId: s.main,
      toSiteId: second,
      lines: [{ itemId, quantity: "8", toBinId: dock }],
    });
    const act = (path: string, body: Json = {}, as: User = s.member) =>
      s.call(as, "POST", `/documents/${draft.id}${path}`, body);
    const total = async () => {
      const road = await inTransitQuantities(db, {
        workspaceId: s.workspaceId,
      });
      const [sum] = await db
        .select({
          onHand: sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}), 0)`,
        })
        .from(inventoryBalanceTable)
        .where(eq(inventoryBalanceTable.itemId, itemId));
      return {
        road: road.reduce((acc, row) => addDecimal(acc, row.quantity), "0"),
        all: road.reduce(
          (acc, row) => addDecimal(acc, row.quantity),
          addDecimal(sum?.onHand ?? "0", "0"),
        ),
      };
    };
    const document = await ok(await act("/post"));
    expect(document.status).toBe("in_transit");
    return { ...s, itemId, second, shelf, dock, draft, act, total };
  }

  it("loses nothing on the way, in parts, and never takes in more than was sent", async () => {
    const t = await shipped();
    const lineId = t.draft.lines[0].id;
    expect(await onHand(t.itemId, t.shelf)).toBe("2");
    expect(await t.total()).toEqual({ road: "8", all: "10" });
    let document = await ok(
      await t.act("/receive", { lines: [{ lineId, quantity: "3" }] }),
    );
    expect(document).toMatchObject({ status: "in_transit" });
    expect(document.lines[0]).toMatchObject({ arrived: "3", inTransit: "5" });
    expect(await onHand(t.itemId, t.dock)).toBe("3");
    expect(await t.total()).toEqual({ road: "5", all: "10" });
    expect(
      (
        await refused(
          await t.act("/receive", { lines: [{ lineId, quantity: "6" }] }),
        )
      ).codes,
    ).toEqual(["over_arrival"]);
    document = await ok(await t.act("/receive"));
    expect(document.status).toBe("posted");
    expect(await t.total()).toEqual({ road: "0", all: "10" });
    // Taken back: what arrived is on its way again.
    document = await ok(await t.act(`/lines/${lineId}/undo`));
    expect(document.status).toBe("in_transit");
    expect(await t.total()).toEqual({ road: "8", all: "10" });
    await ok(await t.act("/receive"));
    await ok(await t.act("/void", { reason: "Never left" }, t.owner));
    expect(await onHand(t.itemId, t.shelf)).toBe("10");
    expect(await t.total()).toEqual({ road: "0", all: "10" });
    await expectExactOpposites(t.draft.id);
  });

  it("takes an arrival in once when two people receive together", async () => {
    const t = await shipped();
    mockAuthenticatedSession(t.member);
    const answers = await Promise.all(
      [0, 1].map(() =>
        t.app.request(
          `/api/inventory/${t.workspaceId}/documents/${t.draft.id}/receive`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
          },
        ),
      ),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(await onHand(t.itemId, t.dock)).toBe("8");
  });

  it("voids while in transit, and refuses once the arrived stock moved on", async () => {
    const road = await shipped();
    await ok(await road.act("/void", { reason: "Came back" }, road.owner));
    expect(await onHand(road.itemId, road.shelf)).toBe("10");

    const t = await shipped();
    await ok(await t.act("/receive"));
    const out = await t.send(t.member, "/documents", {
      kind: "shipment",
      siteId: t.second,
      lines: [{ itemId: t.itemId, quantity: "1" }],
    });
    await t.send(t.member, `/documents/${out.id}/post`);
    const answer = await refused(
      await t.act("/void", { reason: "Too late" }, t.owner),
    );
    expect(answer.status).toBe(422);
    expect(await onHand(t.itemId, t.shelf)).toBe("2");
  });

  it("closes what never arrives: back to the first site, or written off", async () => {
    const back = await shipped();
    const lineId = back.draft.lines[0].id;
    await ok(
      await back.act("/receive", { lines: [{ lineId, quantity: "5" }] }),
    );
    let document = await ok(
      await back.act("/close-transit", { outcome: "returned" }),
    );
    expect(document.status).toBe("posted");
    expect(await onHand(back.itemId, back.shelf)).toBe("5");
    expect(await back.total()).toEqual({ road: "0", all: "10" });
    expect(document.allowedActions).not.toContain("undo_line");
    expect((await back.act(`/lines/${lineId}/undo`)).status).toBe(409);

    const lost = await shipped();
    expect(
      (await lost.act("/close-transit", { outcome: "lost", note: "Fell off" }))
        .status,
    ).toBe(403);
    // Nothing was written off by the member who may only move stock.
    expect(
      (
        await ok(
          await lost.call(lost.member, "GET", `/documents/${lost.draft.id}`),
        )
      ).status,
    ).toBe("in_transit");
    expect(
      (
        await refused(
          await lost.act("/close-transit", { outcome: "lost" }, lost.owner),
        )
      ).codes,
    ).toEqual(["note_missing"]);
    document = await ok(
      await lost.act(
        "/close-transit",
        { outcome: "lost", note: "Fell off" },
        lost.owner,
      ),
    );
    expect(document.status).toBe("posted");
    expect(document.lines[0]).toMatchObject({ arrived: "0", inTransit: null });
    expect(await lost.total()).toEqual({ road: "0", all: "2" });
    const scrap = (await ledgerOf(lost.draft.id)).filter(
      (row) => row.entryType === "scrap",
    );
    expect(scrap).toHaveLength(1);
    // A void brings even that back.
    await ok(await lost.act("/void", { reason: "Found it" }, lost.owner));
    expect(await onHand(lost.itemId, lost.shelf)).toBe("10");
    expect(await repairBalances()).toBe(0);
  });
});

describe("adjustments", () => {
  async function adjusting() {
    const s = await scene();
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    await s.stock(itemId, shelf, "10");
    const adjust = (body: Json) =>
      s.call(s.owner, "POST", "/adjustments", {
        itemId,
        siteId: s.main,
        binId: shelf,
        ...body,
      });
    return { ...s, itemId, shelf, adjust };
  }

  it("needs a reason once reasons exist, and records scrap as scrap", async () => {
    const s = await adjusting();
    expect(
      (await refused(await s.adjust({ mode: "remove", quantity: "1" }))).codes,
    ).toEqual(["note_missing"]);
    await ok(await s.adjust({ mode: "remove", quantity: "1", note: "Lost" }));
    const { reasons } = await ok(
      await s.call(s.owner, "POST", "/reasons", {
        kind: "scrap",
        name: "Broken",
      }),
    );
    expect(
      (
        await refused(
          await s.adjust({ mode: "remove", quantity: "1", note: "Lost" }),
        )
      ).codes,
    ).toEqual(["reason_missing"]);
    const done = await ok(
      await s.adjust({
        mode: "remove",
        quantity: "2",
        reasonId: reasons[0].id,
      }),
    );
    expect(done).toMatchObject({ status: "posted" });
    expect(await ledgerOf(done.id)).toMatchObject([{ entryType: "scrap" }]);
    expect(await onHand(s.itemId, s.shelf)).toBe("7");
    // A used reason is turned off, not deleted.
    expect(
      (await s.call(s.owner, "DELETE", `/reasons/${reasons[0].id}`)).status,
    ).toBe(409);
    expect(
      (
        await s.call(s.owner, "POST", "/reasons", {
          kind: "scrap",
          name: "broken",
        })
      ).status,
    ).toBe(409);
  });

  it("sets a quantity from what is there at that moment", async () => {
    const s = await adjusting();
    await ok(await s.adjust({ mode: "set", quantity: "4", note: "Counted" }));
    expect(await onHand(s.itemId, s.shelf)).toBe("4");
    expect(
      (await s.adjust({ mode: "set", quantity: "4", note: "Counted" })).status,
    ).toBe(409);
    await ok(await s.adjust({ mode: "set", quantity: "9", note: "More" }));
    expect(await onHand(s.itemId, s.shelf)).toBe("9");
    // The unit counts whole pieces.
    expect(
      (await s.adjust({ mode: "set", quantity: "9.5", note: "Half" })).status,
    ).toBe(400);
    await ok(await s.adjust({ mode: "set", quantity: "0", note: "Gone" }));
    expect(await onHand(s.itemId, s.shelf)).toBe("0");
    expect(
      (
        await refused(
          await s.adjust({ mode: "remove", quantity: "1", note: "x" }),
        )
      ).status,
    ).toBe(422);
  });

  it("counts a place once when two people set it at the same moment", async () => {
    const s = await adjusting();
    const set = {
      itemId: s.itemId,
      siteId: s.main,
      mode: "set",
      note: "Found",
    };
    // Nothing was ever booked here, so there is no balance row to lock yet.
    const empty = await s.bin("EMPTY");
    const body = { ...set, binId: empty, quantity: "10" };
    expect(
      await together(s, s.owner, [
        ["/adjustments", body],
        ["/adjustments", body],
      ]),
    ).toEqual([201, 409]);
    expect(await onHand(s.itemId, empty)).toBe("10");
    expect(await repairBalances()).toBe(0);
  });

  it("survives setting and adding at the same moment", async () => {
    const s = await adjusting();
    const place = { itemId: s.itemId, siteId: s.main, binId: s.shelf };
    const add = { ...place, mode: "add", quantity: "1", note: "Found" };
    const set = { ...place, mode: "set", quantity: "50", note: "Counted" };
    const statuses = await together(s, s.owner, [
      ["/adjustments", add],
      ["/adjustments", set],
      ["/adjustments", add],
      ["/adjustments", add],
    ]);
    expect(statuses).toEqual([201, 201, 201, 201]);
    // 50, and one more for every addition that came after it.
    expect(["50", "51", "52", "53"]).toContain(await onHand(s.itemId, s.shelf));
    expect(await repairBalances()).toBe(0);
  });
});

describe("approval of adjustments", () => {
  async function governed({ withProject = true } = {}) {
    const s = await scene();
    const approver = await addWorkspaceMember(s.workspaceId, "admin");
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspaceId,
      recordType: "inventory_adjustment",
      name: "Stock corrections",
      approverUserIds: [approver.id],
      approverRoles: [],
    });
    if (withProject) {
      await db.insert(inventorySettingsTable).values({
        workspaceId: s.workspaceId,
        approvalProjectId: project.id,
      });
    }
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    await s.stock(itemId, shelf, "10");
    const draft = await s.send(s.owner, "/documents", {
      kind: "adjustment",
      siteId: s.main,
      lines: [
        {
          itemId,
          quantity: "3",
          direction: "out",
          fromBinId: shelf,
          note: "Water damage",
        },
      ],
    });
    const act = (path: string, body: Json = {}) =>
      s.call(s.owner, "POST", `/documents/${draft.id}${path}`, body);
    const read = async () =>
      ok(await s.call(s.owner, "GET", `/documents/${draft.id}`));
    const decide = async (decision: string) => {
      const document = await read();
      const [row] = await db
        .select({ requestId: inventoryDocumentTable.approvalRequestId })
        .from(inventoryDocumentTable)
        .where(eq(inventoryDocumentTable.id, draft.id));
      mockAuthenticatedSession(approver);
      const response = await s.app.request(
        `/api/task-approval/task/${document.approval.task.id}/decision`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requestId: row?.requestId, decision }),
        },
      );
      expect(response.status, await response.clone().text()).toBe(200);
    };
    /** Reads until the event of the decision was handled. */
    const until = async (done: (document: Json) => boolean) => {
      for (let tries = 0; tries < 100; tries += 1) {
        const document = await read();
        if (done(document)) return document;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return read();
    };
    return { ...s, approver, itemId, shelf, draft, act, read, decide, until };
  }

  it("asks for the approval project when none is set, and posts nothing", async () => {
    const s = await governed({ withProject: false });
    expect((await refused(await s.act("/post"))).codes).toEqual([
      "approval_required",
    ]);
    expect(await refused(await s.act("/submit"))).toMatchObject({
      status: 422,
      codes: ["approval_project_missing"],
    });
    expect(await s.read()).toMatchObject({ status: "draft", approval: null });
    // The one-step form is refused the same way and leaves no draft behind.
    const before = await db.$count(inventoryDocumentTable);
    const quick = await refused(
      await s.call(s.owner, "POST", "/adjustments", {
        itemId: s.itemId,
        siteId: s.main,
        binId: s.shelf,
        mode: "remove",
        quantity: "1",
        note: "x",
        idempotencyKey: "adjust-key-01",
      }),
    );
    expect(quick.codes).toEqual(["approval_project_missing"]);
    expect(await db.$count(inventoryDocumentTable)).toBe(before);
    expect(await onHand(s.itemId, s.shelf)).toBe("10");
  });

  it("locks while it waits, and posts by itself once approved, only once", async () => {
    const s = await governed();
    let document = await ok(await s.act("/submit"));
    expect(document).toMatchObject({
      status: "in_approval",
      approval: { status: "pending" },
    });
    expect(document.allowedActions).not.toContain("post");
    expect((await refused(await s.act("/post"))).codes).toEqual([
      "approval_pending",
    ]);
    expect(
      (
        await s.call(
          s.owner,
          "PATCH",
          `/documents/${s.draft.id}/lines/${s.draft.lines[0].id}`,
          { quantity: "9" },
        )
      ).status,
    ).toBe(409);
    await s.decide("approved");
    // The approval posts it, as the approver.
    document = await s.until((row) => row.status === "posted");
    expect(document.status).toBe("posted");
    expect(await onHand(s.itemId, s.shelf)).toBe("7");
    const [posted] = await db
      .select({
        postedBy: inventoryDocumentTable.postedBy,
        requestId: inventoryDocumentTable.approvalRequestId,
      })
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, s.draft.id));
    expect(posted?.postedBy).toBe(s.approver.id);
    // Handling the same decision again, or pressing Post, writes nothing.
    await postApproved({
      workspaceId: s.workspaceId,
      documentId: s.draft.id,
      requestId: posted?.requestId ?? "none",
      approverId: s.approver.id,
    });
    expect((await s.act("/post")).status).toBe(409);
    expect(await onHand(s.itemId, s.shelf)).toBe("7");
    expect(
      await db.$count(
        inventoryLedgerTable,
        eq(inventoryLedgerTable.documentId, s.draft.id),
      ),
    ).toBe(1);
    // Nobody widens an approved adjustment afterwards.
    expect(
      (
        await refused(
          await s.act(`/lines/${s.draft.lines[0].id}/correct`, {
            quantity: "4",
            note: "x",
          }),
        )
      ).codes,
    ).toContain("above_approved");
    await ok(
      await s.act(`/lines/${s.draft.lines[0].id}/correct`, {
        quantity: "2",
        note: "x",
      }),
    );
    expect(await onHand(s.itemId, s.shelf)).toBe("8");
  });

  it("goes back to draft when refused or withdrawn, and then needs a new approval", async () => {
    const s = await governed();
    await ok(await s.act("/submit"));
    await s.decide("rejected");
    let document = await s.until((row) => row.status === "draft");
    expect(document).toMatchObject({ status: "draft", approval: null });

    await ok(await s.act("/submit"));
    // Stock moved on meanwhile: the approval can't post it by itself.
    const other = await s.bin("OTHER");
    await ok(
      await s.call(s.owner, "POST", "/moves", {
        itemId: s.itemId,
        siteId: s.main,
        fromBinId: s.shelf,
        toBinId: other,
        quantity: "9",
      }),
    );
    await s.decide("approved");
    document = await s.until((row) => row.approval?.status === "approved");
    expect(document.status).toBe("in_approval");
    expect(document.allowedActions).toContain("post");
    expect(await onHand(s.itemId, s.shelf)).toBe("1");
    // The approval's end reaches the document through an event subscriber,
    // which runs after the decision answers: wait for what it writes.
    const eventually = async <T>(read: () => Promise<T[]>) => {
      let rows = await read();
      for (let tries = 0; rows.length === 0 && tries < 100; tries++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        rows = await read();
      }
      return rows;
    };
    const history = await eventually(() =>
      db
        .select({
          action: recordEventTable.action,
          changes: recordEventTable.changes,
        })
        .from(recordEventTable)
        .where(
          and(
            eq(recordEventTable.recordId, s.draft.id),
            eq(recordEventTable.action, "auto_post_refused"),
          ),
        ),
    );
    expect(history).toEqual([
      { action: "auto_post_refused", changes: { codes: ["negative_stock"] } },
    ]);
    // The submitter is told, without any number.
    const notices = await eventually(() =>
      db
        .select()
        .from(notificationTable)
        .where(eq(notificationTable.type, "stock_adjustment_not_posted")),
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]?.userId).toBe(s.owner.id);
    expect(JSON.stringify(notices[0])).not.toMatch(/"(10|9|3|1)"/);
    // The stock comes back to the shelf for the rest.
    await ok(
      await s.call(s.owner, "POST", "/moves", {
        itemId: s.itemId,
        siteId: s.main,
        fromBinId: other,
        toBinId: s.shelf,
        quantity: "9",
      }),
    );
    // Taken back after approval: changed content needs its own approval.
    document = await ok(await s.act("/withdraw"));
    expect(document).toMatchObject({ status: "draft", approval: null });
    await ok(
      await s.call(
        s.owner,
        "PATCH",
        `/documents/${s.draft.id}/lines/${s.draft.lines[0].id}`,
        { quantity: "9" },
      ),
    );
    expect((await refused(await s.act("/post"))).codes).toEqual([
      "approval_required",
    ]);
    document = await ok(await s.act("/submit"));
    expect(document.approval.status).toBe("pending");
    await ok(await s.act("/withdraw"));
    expect(await onHand(s.itemId, s.shelf)).toBe("10");
  });

  it("asks once for a one-step adjustment that is sent twice", async () => {
    const s = await governed();
    const body = {
      itemId: s.itemId,
      siteId: s.main,
      binId: s.shelf,
      mode: "remove",
      quantity: "1",
      note: "Broken",
      idempotencyKey: "adjust-key-02",
    };
    const first = await s.send(s.owner, "/adjustments", body);
    const again = await s.send(s.owner, "/adjustments", body);
    expect(first.status).toBe("in_approval");
    expect(again).toMatchObject({ id: first.id, status: "in_approval" });
    const waiting = await db.$count(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.status, "in_approval"),
    );
    expect(waiting).toBe(1);
  });

  it("sends a one-step adjustment for approval instead of posting it", async () => {
    const s = await governed();
    const sent = await ok(
      await s.call(s.owner, "POST", "/adjustments", {
        itemId: s.itemId,
        siteId: s.main,
        binId: s.shelf,
        mode: "set",
        quantity: "1",
        note: "Counted",
      }),
    );
    expect(sent.status).toBe("in_approval");
    const document = await ok(
      await s.call(s.owner, "GET", `/documents/${sent.id}`),
    );
    expect(document).toMatchObject({ status: "in_approval" });
    expect(document.lines[0]).toMatchObject({
      quantity: "9",
      direction: "out",
    });
    expect(await onHand(s.itemId, s.shelf)).toBe("10");
  });
});

describe("inspection on receipt", () => {
  async function inspecting({ quality = false } = {}) {
    const s = await scene({ quality });
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    const hold = await s.bin("HOLD", s.main, { nettable: false });
    await db.insert(inventoryItemSettingsTable).values({
      workspaceId: s.workspaceId,
      itemId,
      siteId: s.main,
      inspectOnReceipt: true,
    });
    const receive = async () => {
      const draft = await s.send(s.member, "/documents", {
        kind: "receipt",
        siteId: s.main,
        purpose: "supplier",
        lines: [{ itemId, quantity: "10", toBinId: shelf }],
      });
      return s.call(s.member, "POST", `/documents/${draft.id}/post`, {});
    };
    const useHold = () =>
      s.call(s.owner, "PATCH", `/site-settings/${s.main}`, {
        inspectionBinId: hold,
      });
    return { ...s, itemId, shelf, hold, receive, useHold };
  }

  it("holds the stock until it passed, then puts it away at most once", async () => {
    const s = await inspecting();
    expect((await refused(await s.receive())).codes).toEqual([
      "inspection_bin_missing",
    ]);
    // An available location can't hold stock that waits.
    expect(
      (
        await s.call(s.owner, "PATCH", `/site-settings/${s.main}`, {
          inspectionBinId: s.shelf,
        })
      ).status,
    ).toBe(400);
    await ok(await s.useHold());
    const receipt = await ok(await s.receive());
    const lineId = receipt.lines[0].id;
    expect(receipt.lines[0]).toMatchObject({
      toBin: { code: "HOLD" },
      inspection: { state: "pending", leftToPutAway: "0" },
    });
    expect(
      (await ok(await s.call(s.viewer, "GET", "/documents?waiting=inspection")))
        .documents,
    ).toHaveLength(1);
    const move = {
      itemId: s.itemId,
      siteId: s.main,
      fromBinId: s.hold,
      toBinId: s.shelf,
      quantity: "1",
    };
    expect(
      (await refused(await s.call(s.member, "POST", "/moves", move))).codes,
    ).toContain("inspection_hold");
    const putAway = (quantity: string) =>
      s.call(s.member, "POST", `/documents/${receipt.id}/put-away`, {
        lines: [{ lineId, quantity, toBinId: s.shelf }],
      });
    expect((await putAway("10")).status).toBe(409);
    const inspect = (result: string) =>
      s.call(
        s.member,
        "POST",
        `/documents/${receipt.id}/lines/${lineId}/inspection`,
        { result },
      );
    await ok(await inspect("passed"));
    let document = await ok(await putAway("6"));
    expect(document.lines[0].inspection).toMatchObject({
      putAway: "6",
      leftToPutAway: "4",
    });
    expect(await onHand(s.itemId, s.shelf)).toBe("6");
    expect((await putAway("5")).status).toBe(400);
    // The result stands, and the receipt stays, while stock was put away.
    expect((await inspect("failed")).status).toBe(409);
    const voidReceipt = () =>
      s.call(s.owner, "POST", `/documents/${receipt.id}/void`, {
        reason: "Wrong",
      });
    expect((await refused(await voidReceipt())).codes).toContain(
      "put_away_done",
    );
    const { documents } = await ok(
      await s.call(s.owner, "GET", "/documents?kind=transfer"),
    );
    expect(documents).toMatchObject([{ purpose: "put_away" }]);
    const transfer = await ok(
      await s.call(s.owner, "GET", `/documents/${documents[0].id}`),
    );
    expect(transfer.allowedActions).not.toContain("undo_line");
    await s.send(s.owner, `/documents/${documents[0].id}/void`, {
      reason: "Wrong shelf",
    });
    document = await ok(
      await s.call(s.owner, "GET", `/documents/${receipt.id}`),
    );
    expect(document.lines[0].inspection.leftToPutAway).toBe("10");
    await ok(await voidReceipt());
    expect(await onHand(s.itemId, s.hold)).toBe("0");
  });

  it("keeps what waits for inspection in its place, whoever asks first", async () => {
    const s = await inspecting();
    await ok(await s.useHold());
    const first = await ok(await s.receive());
    const second = await ok(await s.receive());
    const firstLine = first.lines[0].id;
    await s.send(
      s.member,
      `/documents/${first.id}/lines/${firstLine}/inspection`,
      { result: "passed" },
    );
    // Twenty in the hold, ten of them free: only one of two moves fits.
    const move = {
      itemId: s.itemId,
      siteId: s.main,
      fromBinId: s.hold,
      toBinId: s.shelf,
      quantity: "10",
      acknowledgedWarnings: ["leaves_hold"],
    };
    expect(
      await together(s, s.member, [
        ["/moves", move],
        ["/moves", move],
      ]),
    ).toEqual([201, 422]);
    expect(await onHand(s.itemId, s.hold)).toBe("10");
    // The free ten are gone, so putting the first receipt away would take
    // the second one's.
    const answer = await refused(
      await s.call(s.member, "POST", `/documents/${first.id}/put-away`, {
        lines: [{ lineId: firstLine, quantity: "10", toBinId: s.shelf }],
      }),
    );
    expect(answer.codes).toContain("inspection_hold");
    expect(await onHand(s.itemId, s.hold)).toBe("10");
    expect(second.lines[0].inspection.state).toBe("pending");
  });

  it("puts away once when two people do it together", async () => {
    const s = await inspecting();
    await ok(await s.useHold());
    const receipt = await ok(await s.receive());
    const lineId = receipt.lines[0].id;
    await s.send(
      s.member,
      `/documents/${receipt.id}/lines/${lineId}/inspection`,
      { result: "passed" },
    );
    mockAuthenticatedSession(s.member);
    const answers = await Promise.all(
      [0, 1].map(() =>
        s.app.request(
          `/api/inventory/${s.workspaceId}/documents/${receipt.id}/put-away`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              lines: [{ lineId, quantity: "10", toBinId: s.shelf }],
            }),
          },
        ),
      ),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    expect(await onHand(s.itemId, s.shelf)).toBe("10");
  });

  it("keeps failed stock on hold and opens one NCR for it", async () => {
    const s = await inspecting({ quality: true });
    await ok(await s.useHold());
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const receipt = await ok(await s.receive());
    const line = `/documents/${receipt.id}/lines/${receipt.lines[0].id}`;
    const issue = () =>
      s.call(s.member, "POST", `${line}/issue`, { projectId: project.id });
    expect((await issue()).status).toBe(409);
    await s.send(s.member, `${line}/inspection`, { result: "failed" });
    const first = await ok(await issue());
    expect(await ok(await issue())).toEqual(first);
    expect((await s.call(s.viewer, "POST", `${line}/issue`, {})).status).toBe(
      403,
    );
    const document = await ok(
      await s.call(s.owner, "GET", `/documents/${receipt.id}`),
    );
    expect(document.lines[0].inspection).toMatchObject({
      state: "failed",
      issue: { id: first.issueId },
    });
    // In a project the caller can't see, only that there is one.
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, project.id));
    const hidden = await refused(
      await s.call(s.member, "POST", `${line}/issue`, {}),
    );
    expect(hidden.status).toBe(409);
    expect(hidden.text).not.toContain(first.issueId);
    // Failed stock may be used after all, but only knowingly.
    const move = {
      itemId: s.itemId,
      siteId: s.main,
      fromBinId: s.hold,
      toBinId: s.shelf,
      quantity: "1",
    };
    const warned = await refused(
      await s.call(s.member, "POST", "/moves", move),
    );
    expect(warned).toMatchObject({ status: 409, codes: ["leaves_hold"] });
    await s.send(s.member, "/moves", {
      ...move,
      acknowledgedWarnings: warned.codes,
    });
  });

  it("lets the item's checklist decide while the Quality app is on", async () => {
    const s = await inspecting({ quality: true });
    await ok(await s.useHold());
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(schema.projectTable)
      .set({ inspectionsEnabled: true })
      .where(eq(schema.projectTable.id, project.id));
    const inspection = async (method: string, path: string, body?: unknown) => {
      mockAuthenticatedSession(s.owner);
      return ok(
        await s.app.request(`/api/inspection${path}`, {
          method,
          headers: { "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
    };
    const checklist = await inspection(
      "POST",
      `/project/${project.id}/checklists`,
      {
        name: "Incoming goods",
        sections: [
          {
            id: "s1",
            title: "Look",
            items: [{ id: "clean", kind: "pass_fail", label: "Clean" }],
          },
        ],
      },
    );
    await db
      .update(inventoryItemSettingsTable)
      .set({ inspectionChecklistId: checklist.id })
      .where(eq(inventoryItemSettingsTable.itemId, s.itemId));
    const receipt = await ok(await s.receive());
    const line = `/documents/${receipt.id}/lines/${receipt.lines[0].id}`;
    expect(receipt.lines[0].inspection.needsChecklist).toBe(true);
    expect(
      (
        await s.call(s.member, "POST", `${line}/inspection`, {
          result: "passed",
        })
      ).status,
    ).toBe(409);
    let document = await s.send(s.owner, `${line}/inspection-run`);
    const run = document.lines[0].inspection.run;
    expect(run).toMatchObject({ status: "pending" });
    expect(
      (await s.call(s.owner, "POST", `${line}/inspection-run`)).status,
    ).toBe(409);
    await inspection("POST", `/run/${run.id}/start`, {});
    await inspection("PUT", `/run/${run.id}/items/clean`, { result: "fail" });
    await inspection("POST", `/run/${run.id}/complete`, {
      statement: "I performed this inspection.",
    });
    for (let tries = 0; tries < 100; tries += 1) {
      document = await ok(
        await s.call(s.owner, "GET", `/documents/${receipt.id}`),
      );
      if (document.lines[0].inspection.state !== "pending") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(document.lines[0].inspection.state).toBe("failed");
    const { issueId } = await s.send(s.owner, `${line}/issue`);
    expect(issueId).toBeTruthy();
  });
});

describe("postings for another record", () => {
  it("applies the tolerance, posts with the caller's problems and tells the source of a void", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const service = await s.item("SERVICE", "none");
    const shelf = await s.bin("SHELF");
    const original = documentSource("purchase_order");
    const reversed: Json[] = [];
    registerDocumentSource("purchase_order", {
      read: { purchase_order: ["read"] },
      onReversed: async (_context, input) => {
        reversed.push(input);
      },
      label: async (_workspaceId, ids) =>
        new Map(ids.map((id) => [id, { number: `PO-${id}`, projectId: null }])),
    });
    try {
      const post = (
        kind: "receipt" | "shipment",
        quantity: string,
        extra: Json = {},
      ) =>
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
              postingDate: utcDateOf(new Date()),
              source: { type: "purchase_order", id: "o1" },
              postStock: true,
              ...extra,
              lines: [
                {
                  itemId,
                  quantity,
                  binId: shelf,
                  sourceLineId: "l1",
                  ...(kind === "shipment"
                    ? { limit: { ordered: "10", alreadyPosted: "0" } }
                    : {}),
                },
                ...(kind === "receipt"
                  ? [
                      { itemId: service, quantity: "1", sourceLineId: "l2" },
                      {
                        itemId: null,
                        description: "Freight",
                        quantity: "1",
                        sourceLineId: "l3",
                      },
                    ]
                  : []),
              ],
            }),
        ).then((answer) => answer.result);
      const receipt = await post("receipt", "20");
      expect(await onHand(itemId, shelf)).toBe("20");
      expect(await ledgerOf(receipt.documentId)).toHaveLength(1);
      const path = `/documents/${receipt.documentId}`;
      let document = await ok(await s.call(s.owner, "GET", path));
      expect(document).toMatchObject({
        source: { number: "PO-o1" },
        status: "posted",
      });
      const line = document.lines.find((row: Json) => row.item?.id === itemId);
      expect(
        (
          await refused(
            await s.call(s.owner, "POST", `${path}/lines/${line.id}/correct`, {
              quantity: "25",
              note: "x",
            }),
          )
        ).codes,
      ).toEqual(["source_line_increase"]);
      await ok(
        await s.call(s.owner, "POST", `${path}/lines/${line.id}/correct`, {
          quantity: "15",
          note: "x",
        }),
      );
      expect(reversed.at(-1)).toMatchObject({
        lines: [{ sourceLineId: "l1", quantity: "5" }],
      });

      const codes = async (promise: Promise<unknown>) => {
        const error = (await promise.then(
          () => null,
          (caught: unknown) => caught,
        )) as { status: number; res?: Response } | null;
        const body = (await error?.res?.clone().json()) as Json | undefined;
        return {
          status: error?.status,
          codes: (body?.problems as Json[] | undefined)?.map((p) => p.code),
        };
      };
      // No tolerance: never more than ordered.
      expect(await codes(post("shipment", "10.5"))).toEqual({
        status: 422,
        codes: ["over_shipment"],
      });
      await ok(
        await s.call(s.owner, "PATCH", "/settings", {
          overShipmentTolerancePct: "10",
        }),
      );
      expect(await codes(post("shipment", "11"))).toEqual({
        status: 409,
        codes: ["over_shipment"],
      });
      expect((await codes(post("shipment", "11.5"))).status).toBe(422);
      await ok(
        await s.call(s.owner, "PATCH", "/settings", {
          overShipmentWithinTolerance: "silent",
        }),
      );
      const shipment = await post("shipment", "11");
      expect(await onHand(itemId, shelf)).toBe("4");
      await s.send(s.owner, `/documents/${shipment.documentId}/void`, {
        reason: "x",
      });
      document = await s.send(s.owner, `${path}/void`, { reason: "x" });
      expect(document.status).toBe("voided");
      expect(reversed.at(-1)?.lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ sourceLineId: "l1", quantity: "15" }),
          expect.objectContaining({ sourceLineId: "l3", quantity: "1" }),
        ]),
      );
      expect(await onHand(itemId, shelf)).toBe("0");

      // While the app is off only the quantities are recorded.
      const plain = await post("receipt", "5", { postStock: false });
      const plainPath = `/documents/${plain.documentId}`;
      document = await ok(await s.call(s.owner, "GET", plainPath));
      const counted = document.lines.find(
        (row: Json) => row.item?.id === itemId,
      );
      // Correcting it later, with the app on, brings nothing into stock.
      await s.send(s.owner, `${plainPath}/lines/${counted.id}/correct`, {
        quantity: "3",
        note: "x",
      });
      expect(await ledgerOf(plain.documentId)).toHaveLength(0);

      // It can be taken back with the app off, while Purchasing is on.
      await db
        .update(workspaceAppTable)
        .set({ enabled: false })
        .where(eq(workspaceAppTable.workspaceId, s.workspaceId));
      const takeBack = () =>
        s.call(s.owner, "POST", `${plainPath}/void`, { reason: "x" });
      expect((await takeBack()).status).toBe(403);
      await db.insert(workspaceAppTable).values({
        workspaceId: s.workspaceId,
        appKey: "purchasing",
        enabled: true,
        enabledBy: s.owner.id,
      });
      expect((await s.call(s.member, "POST", `${plainPath}/void`)).status).toBe(
        403,
      );
      expect((await ok(await takeBack())).status).toBe("voided");
      expect(reversed.at(-1)?.lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ sourceLineId: "l1", quantity: "3" }),
        ]),
      );
      expect((await s.call(s.owner, "GET", plainPath)).status).toBe(403);
      expect(await onHand(itemId, shelf)).toBe("0");
    } finally {
      if (original) registerDocumentSource("purchase_order", original);
    }
  });
});

describe("settings, audit and the nightly check", () => {
  it("checks storage rules written in the settings", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const warm = await s.bin("WARM");
    const cold = await s.bin("COLD", s.main, { storageTypes: ["cold"] });
    const rule = {
      name: "Keep cold",
      storageTypes: ["cold"],
      severity: "block",
    };
    expect((await s.call(s.owner, "POST", "/storage-rules", rule)).status).toBe(
      400,
    );
    const { rules, storageTypes } = await s.send(s.owner, "/storage-rules", {
      ...rule,
      itemId,
    });
    expect(storageTypes).toEqual(["cold"]);
    const draft = await s.send(s.member, "/documents", {
      kind: "receipt",
      siteId: s.main,
      lines: [{ itemId, quantity: "1", toBinId: warm }],
    });
    const post = () =>
      s.call(s.member, "POST", `/documents/${draft.id}/post`, {});
    expect((await refused(await post())).codes).toEqual(["storage_rule"]);
    await ok(
      await s.call(
        s.member,
        "PATCH",
        `/documents/${draft.id}/lines/${draft.lines[0].id}`,
        { toBinId: cold },
      ),
    );
    await ok(await post());
    await ok(await s.call(s.owner, "DELETE", `/storage-rules/${rules[0].id}`));
  });

  it("writes audit entries without quantities", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const receipt = await s.stock(itemId, null, "12345");
    await s.send(s.owner, `/documents/${receipt.id}/void`, { reason: "x" });
    await settleAuditWrites();
    const rows = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.targetId, receipt.id));
    expect(rows.map((row) => row.action).sort()).toEqual([
      "inventory.document_posted",
      "inventory.document_voided",
    ]);
    expect(withoutIds(JSON.stringify(rows))).not.toContain("12345");
  });

  it("sets a balance right that something else changed", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    await s.stock(itemId, null, "5");
    expect(await checkBalancesOnce()).toMatchObject({ repaired: 0 });
    await db
      .update(inventoryBalanceTable)
      .set({ onHand: "7" })
      .where(eq(inventoryBalanceTable.itemId, itemId));
    expect(await checkBalancesOnce()).toMatchObject({ repaired: 1 });
    expect(await onHand(itemId, null)).toBe("5");
  });

  it("prints the packing slip and the receipt", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const receipt = await s.stock(itemId, null, "5");
    const shipment = await s.send(s.member, "/documents", {
      kind: "shipment",
      siteId: s.main,
      partnerName: "Acme",
      lines: [{ itemId, quantity: "2" }],
    });
    mockAuthenticatedSession(s.viewer);
    const pdf = (id: string, key: string) =>
      s.app.request(
        `/api/workspace/${s.workspaceId}/records/inventory_document/${id}/pdf/${key}`,
      );
    for (const [id, key] of [
      [receipt.id, "receipt"],
      [shipment.id, "packing-slip"],
    ] as const) {
      const response = await pdf(id, key);
      expect(response.status, key).toBe(200);
      expect(response.headers.get("content-type")).toContain("pdf");
    }
    expect((await pdf(receipt.id, "packing-slip")).status).toBe(404);
  });
});
