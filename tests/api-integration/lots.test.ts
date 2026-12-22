import { and, eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db, { type schema } from "../../apps/api/src/database";
import {
  auditLogTable,
  inventoryBalanceTable,
  itemTable,
  lotHoldTable,
  lotSettingsTable,
  lotTable,
  notificationTable,
  projectMemberTable,
  projectTable,
  recordEventTable,
  siteTable,
  unitTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  type PostSourceDocumentInput,
  postSourceDocument,
} from "../../apps/api/src/inventory-document/post-source";
import { tellAboutExpiringLots } from "../../apps/api/src/lot/expiry-notices";
import { createWorkOrder } from "../../apps/api/src/work-order/service";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { posting } from "./helpers/production";

// The Lots module through its real routes: finding and changing lots, holds,
// splitting and merging, the trace up and down, recalls, the lots an NCR
// names and the expiry notice. Stock by lot is in lots-stock.test.ts.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

beforeEach(async () => {
  await resetTestDatabase();
});

async function ok(response: Response): Promise<Json> {
  const text = await response.text();
  expect([200, 201, 204], text).toContain(response.status);
  return text ? (JSON.parse(text) as Json) : {};
}

const ALL_APPS = ["items", "inventory", "lots", "quality", "production"];

async function scene(apps: string[] = ALL_APPS) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  for (const appKey of apps) {
    await db.insert(workspaceAppTable).values({
      workspaceId,
      appKey: appKey as "lots",
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const { project } = await createProjectFixture({ workspaceId });
  const [unit] = await db
    .insert(unitTable)
    .values({
      workspaceId,
      code: "EA",
      name: "Each",
      dimension: "count",
      decimals: 2,
    })
    .returning();
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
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
        unitId: unit?.id ?? "",
        tracking,
      })
      .returning();
    return row?.id ?? "";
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
  const lots = (as: User, method: string, path: string, body?: unknown) =>
    at(as, method, `/lots/${workspaceId}${path}`, body);
  const send = async (path: string, body: unknown = {}, as: User = owner) =>
    ok(await lots(as, "POST", path, body));
  const get = async (path: string, as: User = owner) =>
    ok(await lots(as, "GET", path));
  const documents = `/inventory/${workspaceId}/documents`;
  const document = async (kind: string, lines: Json[], extra: Json = {}) => {
    const draft = await ok(
      await at(owner, "POST", documents, { kind, siteId, lines, ...extra }),
    );
    return ok(await at(owner, "POST", `${documents}/${draft.id}/post`, {}));
  };
  /** Receives one lot and answers its id. */
  const receive = async (
    itemId: string,
    number: string,
    quantity = "10",
    more: Json = {},
  ): Promise<string> => {
    const posted = await document("receipt", [
      { itemId, quantity, lots: [{ number, quantity, ...more }] },
    ]);
    return posted.lines[0].lots[0].lot.id;
  };
  const ship = (
    itemId: string,
    lotId: string,
    quantity: string,
    partnerName: string,
  ) =>
    document("shipment", [{ itemId, quantity, lots: [{ lotId, quantity }] }], {
      partnerName,
    });
  /** A work order that takes lots and makes one; answers the new lot. */
  const make = async (
    used: { itemId: string; lotId: string; quantity: string }[],
    made: { itemId: string; number?: string; quantity: string },
    projectId = project.id,
  ) =>
    posting(workspaceId, owner.id, async (context) => {
      const order = await createWorkOrder(context, {
        workspaceId,
        userId: owner.id,
        itemId: made.itemId,
        quantity: made.quantity,
        projectId,
      });
      const source = (
        kind: "issue" | "receipt",
        lines: PostSourceDocumentInput["lines"],
      ) =>
        postSourceDocument(context, {
          workspaceId,
          userId: owner.id,
          kind,
          siteId,
          postingDate: new Date().toISOString().slice(0, 10),
          source: { type: "work_order", id: order.id },
          lines,
          postStock: true,
        });
      const issued = await source(
        "issue",
        used.map(({ lotId, ...line }) => ({
          ...line,
          lots: [{ lotId, quantity: line.quantity }],
        })),
      );
      const received = await source("receipt", [
        {
          itemId: made.itemId,
          quantity: made.quantity,
          ...(made.number
            ? { lots: [{ number: made.number, quantity: made.quantity }] }
            : {}),
        },
      ]);
      return {
        orderId: order.id,
        orderNumber: order.number,
        issueId: issued.documentId,
        lotId: received.lines[0]?.lots?.[0]?.lotId ?? "",
      };
    });
  return {
    owner,
    workspaceId,
    project,
    siteId,
    item,
    at,
    lots,
    send,
    get,
    documents,
    document,
    receive,
    ship,
    make,
  };
}

const statusOf = async (lotId: string) => {
  const [row] = await db
    .select({ status: lotTable.status })
    .from(lotTable)
    .where(eq(lotTable.id, lotId));
  return row?.status;
};
const onHand = async (lotId: string) =>
  (
    await db
      .select({ onHand: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.lotId, lotId))
  ).reduce((sum, row) => sum + Number(row.onHand), 0);
const steps = async (recordId: string) =>
  (
    await db
      .select({ action: recordEventTable.action })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, recordId))
      .orderBy(recordEventTable.createdAt)
  ).map((row) => row.action);
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const numbers = (rows: Json[]) => rows.map((row) => row.number).sort();

describe("the lots list and a lot's page", () => {
  it("finds lots by number, item, status, stock and expiry, and pages", async () => {
    const s = await scene();
    const steel = await s.item("STEEL");
    const bolt = await s.item("BOLT", "serial");
    const a = await s.receive(steel, "HEAT-1", "10", {
      expiresOn: inDays(5),
      supplierLot: "SUP-77",
    });
    await s.receive(steel, "HEAT-2", "4");
    const used = await s.receive(steel, "HEAT-3", "3");
    await s.receive(bolt, "SN-1", "1");
    await s.ship(steel, used, "3", "Buyer");
    await s.send(`/lots/${a}/hold`, { reason: "Certificate missing" });

    const find = async (query: string) =>
      numbers((await s.get(`/lots?${query}`)).lots);
    expect(await find("")).toEqual(["HEAT-1", "HEAT-2", "HEAT-3", "SN-1"]);
    expect(await find("q=heat")).toEqual(["HEAT-1", "HEAT-2", "HEAT-3"]);
    expect(await find("q=sup-77")).toEqual(["HEAT-1"]);
    expect(await find("q=bolt")).toEqual(["SN-1"]);
    expect(await find("view=in_stock")).toEqual(["HEAT-1", "HEAT-2", "SN-1"]);
    expect(await find("view=used_up")).toEqual(["HEAT-3"]);
    expect(await find("view=expiring")).toEqual(["HEAT-1"]);
    expect(await find("view=expired")).toEqual([]);
    expect(await find("status=on_hold")).toEqual(["HEAT-1"]);
    expect(await find("kind=serial")).toEqual(["SN-1"]);
    expect(await find(`itemId=${steel}&siteId=${s.siteId}`)).toEqual([
      "HEAT-1",
      "HEAT-2",
    ]);

    const first = await s.get("/lots?limit=3");
    expect(first.hasAny).toBe(true);
    const second = await s.get(`/lots?limit=3&cursor=${first.nextCursor}`);
    expect(numbers([...first.lots, ...second.lots])).toEqual([
      "HEAT-1",
      "HEAT-2",
      "HEAT-3",
      "SN-1",
    ]);
    expect(second.nextCursor).toBeNull();

    const lot = await s.get(`/lots/${a}`);
    expect(lot).toMatchObject({
      number: "HEAT-1",
      status: "on_hold",
      expiry: "soon",
      onHand: "10",
      available: "0",
      sourceDocument: { kind: "receipt" },
      holds: [{ source: "manual", reason: "Certificate missing" }],
    });
    expect(lot.stock).toMatchObject([{ onHand: "10", available: false }]);

    const file = await s.lots(s.owner, "GET", "/lots.csv?view=in_stock");
    expect(file.headers.get("content-type")).toContain("text/csv");
    const csv = await file.text();
    expect(csv).toContain("HEAT-1");
    expect(csv).not.toContain("HEAT-3");
    expect(csv).not.toMatch(/cost|price/i);
  });

  it("changes a lot, asks why its expiry date moves, and keeps numbers unique", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const lotId = await s.receive(itemId, "A", "5", { expiresOn: inDays(30) });
    await s.receive(itemId, "B", "5");
    const patch = (body: Json) =>
      s.lots(s.owner, "PATCH", `/lots/${lotId}`, body);
    expect((await patch({ expiresOn: inDays(90) })).status).toBe(400);
    expect((await patch({ number: "b" })).status).toBe(409);
    expect((await patch({ expiresOn: "2026-02-30" })).status).toBe(400);
    const saved = await ok(
      await patch({
        number: "A-1",
        expiresOn: inDays(90),
        reason: "Retested by the lab",
        notes: "Keep dry",
      }),
    );
    expect(saved).toMatchObject({
      number: "A-1",
      expiresOn: inDays(90),
      notes: "Keep dry",
    });
    await ok(await patch({ notes: null }));
    const history = await steps(lotId);
    expect(history).toEqual(expect.arrayContaining(["expiry_changed"]));
    expect(history.at(-1)).toBe("updated");
  });

  it("lets two people change it at once without losing either", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const lotId = await s.receive(itemId, "A", "10");
    const holds = await Promise.all([
      s.lots(s.owner, "POST", `/lots/${lotId}/hold`, { reason: "First" }),
      s.lots(s.owner, "POST", `/lots/${lotId}/hold`, { reason: "Second" }),
      s.lots(s.owner, "PATCH", `/lots/${lotId}`, { notes: "Third" }),
    ]);
    expect(holds.map((answer) => answer.status)).toEqual([200, 200, 200]);
    const lot = await s.get(`/lots/${lotId}`);
    expect(lot.holds).toHaveLength(2);
    expect(lot).toMatchObject({ status: "on_hold", notes: "Third" });

    // Two splits that together want more than there is: one is refused.
    for (const hold of lot.holds) {
      await s.send(`/lots/${lotId}/holds/${hold.id}/release`);
    }
    const splits = await Promise.all(
      ["S1", "S2"].map((number) =>
        s.lots(s.owner, "POST", `/lots/${lotId}/split`, {
          siteId: s.siteId,
          quantity: "6",
          number,
        }),
      ),
    );
    expect(splits.map((answer) => answer.status).sort()).toEqual([201, 422]);
    expect(await onHand(lotId)).toBe(4);
  });
});

describe("who may do what", () => {
  it("lets viewers read, and keeps guests and strangers out", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const lotId = await s.receive(itemId, "A");
    const other = await s.receive(itemId, "B");
    const recall = await s.send("/recalls", {
      lotIds: [lotId],
      title: "Cracks",
      reason: "Cracked in the press",
      projectId: null,
    });
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    const why = { reason: "Because of it" };
    const reads = [
      "/lots",
      "/lots.csv",
      `/lots/${lotId}`,
      `/trace/${lotId}`,
      `/trace/${lotId}/csv?direction=down`,
      "/recalls",
      `/recalls/${recall.id}`,
      `/recalls/${recall.id}/csv`,
    ];
    const writes: [string, string, Json][] = [
      ["PATCH", `/lots/${lotId}`, { notes: "x" }],
      ["POST", `/lots/${lotId}/hold`, why],
      ["POST", `/lots/${lotId}/reject`, why],
      ["POST", `/lots/${lotId}/accept`, why],
      ["POST", `/lots/${lotId}/split`, { siteId: s.siteId, quantity: "1" }],
      ["POST", `/lots/${lotId}/merge`, { lotIds: [other] }],
      [
        "POST",
        "/recalls",
        { lotIds: [lotId], title: "T", ...why, projectId: null },
      ],
      ["PATCH", `/recalls/${recall.id}`, { title: "Other" }],
      ["POST", `/recalls/${recall.id}/look-again`, {}],
      ["POST", `/recalls/${recall.id}/hold`, {}],
      ["POST", `/recalls/${recall.id}/close`, { release: true }],
    ];
    for (const path of reads) {
      expect((await s.lots(viewer, "GET", path)).status, path).toBe(200);
      for (const person of [guest, stranger]) {
        expect([403, 404], path).toContain(
          (await s.lots(person, "GET", path)).status,
        );
      }
    }
    for (const [method, path, body] of writes) {
      for (const person of [viewer, guest, stranger]) {
        expect([403, 404], `${method} ${path}`).toContain(
          (await s.lots(person, method, path, body)).status,
        );
      }
    }
    expect(await statusOf(lotId)).toBe("on_hold");
    expect((await s.get(`/lots/${lotId}`, viewer)).allowedActions).toEqual([]);
  });

  it("answers 404 for a lot or recall of another workspace", async () => {
    const s = await scene();
    const theirs = await scene();
    const itemId = await theirs.item("STEEL");
    const lotId = await theirs.receive(itemId, "SECRET");
    const recall = await theirs.send("/recalls", {
      lotIds: [lotId],
      title: "Theirs",
      reason: "Not ours",
      projectId: null,
    });
    const mine = await s.receive(await s.item("STEEL"), "MINE");
    for (const [method, path, body] of [
      ["GET", `/lots/${lotId}`, undefined],
      ["PATCH", `/lots/${lotId}`, { notes: "x" }],
      ["POST", `/lots/${lotId}/hold`, { reason: "Because" }],
      ["GET", `/trace/${lotId}`, undefined],
      ["GET", `/recalls/${recall.id}`, undefined],
      ["POST", `/recalls/${recall.id}/close`, { release: true }],
      ["POST", `/lots/${mine}/merge`, { lotIds: [lotId] }],
      ["POST", "/recalls/preview", { lotIds: [mine, lotId] }],
    ] as const) {
      const answer = await s.lots(s.owner, method, path, body);
      expect(answer.status, `${method} ${path}`).toBe(404);
      expect(await answer.text()).not.toContain("SECRET");
    }
  });

  it("is closed while the Lots app is off", async () => {
    const s = await scene(["items", "inventory"]);
    for (const path of ["/lots", "/lots/x", "/trace/x", "/recalls"]) {
      const answer = await s.lots(s.owner, "GET", path);
      expect(answer.status, path).toBe(403);
      expect(await answer.text()).toContain("APP_DISABLED");
    }
  });
});

describe("holds and rejections", () => {
  it("frees a lot once its last hold is released", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const lotId = await s.receive(itemId, "A");
    expect(
      (await s.lots(s.owner, "POST", `/lots/${lotId}/hold`, { reason: " " }))
        .status,
    ).toBe(400);
    const key = { idempotencyKey: "hold-once-only" };
    await s.send(`/lots/${lotId}/hold`, { reason: "Wrong label", ...key });
    const again = await s.send(`/lots/${lotId}/hold`, {
      reason: "Wrong label",
      ...key,
    });
    expect(again.holds).toHaveLength(1);
    const two = await s.send(`/lots/${lotId}/hold`, { reason: "Also wet" });
    expect(two.holds).toHaveLength(2);
    const [first, second] = two.holds as Json[];
    const one = await s.send(`/lots/${lotId}/holds/${first?.id}/release`, {
      note: "Label fixed",
    });
    expect(one.status).toBe("on_hold");
    const none = await s.send(`/lots/${lotId}/holds/${second?.id}/release`);
    expect(none).toMatchObject({ status: "available", available: "10" });
    expect(
      (
        await s.lots(
          s.owner,
          "POST",
          `/lots/${lotId}/holds/${second?.id}/release`,
          {},
        )
      ).status,
    ).toBe(409);
    expect(await steps(lotId)).toEqual(
      expect.arrayContaining(["held", "held", "hold_released"]),
    );
    await settleAuditWrites();
    const audit = await db
      .select()
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.workspaceId, s.workspaceId),
          eq(auditLogTable.action, "lot.status_changed"),
        ),
      );
    expect(audit.map((entry) => entry.metadata)).toEqual(
      expect.arrayContaining([
        { status: "on_hold", previousStatus: "available" },
        { status: "available", previousStatus: "on_hold" },
      ]),
    );
    expect(audit).toHaveLength(2);
  });

  it("rejects a lot until it is accepted again", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const lotId = await s.receive(itemId, "A");
    const rejected = await s.send(`/lots/${lotId}/reject`, {
      reason: "Cracked",
    });
    expect(rejected).toMatchObject({ status: "rejected", available: "0" });
    expect(rejected.allowedActions).toContain("accept");
    expect(rejected.allowedActions).not.toContain("reject");
    await expect(s.ship(itemId, lotId, "1", "Buyer")).rejects.toThrow(
      /lot_rejected|rejected/,
    );
    const accepted = await s.send(`/lots/${lotId}/accept`, {
      reason: "Measured again",
    });
    expect(accepted).toMatchObject({ status: "available", available: "10" });
  });
});

describe("splitting and merging", () => {
  it("splits a part off with its dates and holds", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const expiresOn = inDays(40);
    const lotId = await s.receive(itemId, "A", "10", { expiresOn });
    await s.send(`/lots/${lotId}/hold`, { reason: "Wet" });
    const split = (body: Json) =>
      s.lots(s.owner, "POST", `/lots/${lotId}/split`, {
        siteId: s.siteId,
        ...body,
      });
    expect((await split({ quantity: "10" })).status).toBe(409);
    expect((await split({ quantity: "0" })).status).toBe(400);
    expect((await split({ quantity: "1", number: "A" })).status).toBe(409);
    const part = await ok(await split({ quantity: "4", number: "A-PART" }));
    const child = await s.get(`/lots/${part.lotId}`);
    expect(child).toMatchObject({
      number: "A-PART",
      expiresOn,
      status: "on_hold",
      onHand: "4",
      holds: [{ reason: "Wet" }],
    });
    expect(await onHand(lotId)).toBe(6);
    const trace = await s.get(`/trace/${part.lotId}`);
    expect(numbers(trace.up.lots)).toEqual(["A", "A-PART"]);
    expect(trace.up.links).toMatchObject([{ kind: "split", quantity: "4" }]);

    const serial = await s.receive(await s.item("BOLT", "serial"), "SN", "1");
    expect(
      (
        await s.lots(s.owner, "POST", `/lots/${serial}/split`, {
          siteId: s.siteId,
          quantity: "1",
        })
      ).status,
    ).toBe(400);
  });

  it("keeps the quantities in the history from people who may not see stock", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const a = await s.receive(itemId, "A", "10");
    const b = await s.receive(itemId, "B", "7");
    const part = await s.send(`/lots/${a}/split`, {
      siteId: s.siteId,
      quantity: "4",
      number: "A-PART",
    });
    await ok(
      await s.lots(s.owner, "POST", `/lots/${a}/merge`, { lotIds: [b] }),
    );
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "reader",
      permission: JSON.stringify({ workspace: ["read"], lot: ["read"] }),
    });
    const reader = await addWorkspaceMember(s.workspaceId, "reader");
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    for (const [lotId, action, lot, quantity] of [
      [a, "split", "A-PART", "4 EA"],
      [part.lotId, "split_from", "A", "4 EA"],
      [b, "merged_into", "A", "7 EA"],
    ]) {
      const told = async (as: User) => {
        const { events } = await ok(
          await s.at(
            as,
            "GET",
            `/workspace/${s.workspaceId}/records/inventory_lot/${lotId}/history`,
          ),
        );
        return (events as Json[]).find((event) => event.action === action)
          ?.changes;
      };
      expect(await told(viewer), action).toEqual({ lot, quantity });
      expect(await told(reader), action).toEqual({ lot });
    }
  });

  it("merges after saying what is lost, and only lots that can be used", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const a = await s.receive(itemId, "A", "10", { expiresOn: inDays(40) });
    const b = await s.receive(itemId, "B", "5", {
      expiresOn: inDays(20),
      supplierLot: "X",
    });
    const merge = (body: Json) =>
      s.lots(s.owner, "POST", `/lots/${a}/merge`, { lotIds: [b], ...body });
    const asked = await merge({});
    expect(asked.status).toBe(409);
    const { problems } = (await asked.json()) as Json;
    const codes = (problems as Json[]).map((problem) => problem.code);
    expect(codes.sort()).toEqual([
      "merge_details_differ",
      "merge_earliest_expiry",
    ]);
    const other = await s.receive(await s.item("OTHER"), "O");
    expect(
      (await merge({ lotIds: [other], acknowledgedWarnings: codes })).status,
    ).toBe(400);
    await s.send(`/lots/${b}/hold`, { reason: "Wet" });
    expect((await merge({ acknowledgedWarnings: codes })).status).toBe(409);
    const held = await s.get(`/lots/${b}`);
    await s.send(`/lots/${b}/holds/${held.holds[0].id}/release`);
    const merged = await ok(await merge({ acknowledgedWarnings: codes }));
    expect(merged).toMatchObject({
      number: "A",
      onHand: "15",
      expiresOn: inDays(20),
      supplierLot: null,
    });
    expect(await onHand(b)).toBe(0);
    const down = (await s.get(`/trace/${b}?direction=down`)).down;
    expect(numbers(down.lots)).toEqual(["A", "B"]);
  });
});

describe("trace and recall", () => {
  /** Two heats into two levels of product, one of them sent out. */
  async function built() {
    const s = await scene();
    const steel = await s.item("STEEL");
    const frame = await s.item("FRAME");
    const bike = await s.item("BIKE");
    const loose = await s.item("LOOSE", "quantity");
    const heat = await s.receive(steel, "HEAT-1", "20");
    const other = await s.receive(steel, "HEAT-2", "20");
    const first = await s.make(
      [{ itemId: steel, lotId: heat, quantity: "5" }],
      { itemId: frame, number: "FR-1", quantity: "4" },
    );
    const second = await s.make(
      [{ itemId: frame, lotId: first.lotId, quantity: "2" }],
      { itemId: bike, number: "BK-1", quantity: "2" },
    );
    const untracked = await s.make(
      [{ itemId: steel, lotId: heat, quantity: "1" }],
      { itemId: loose, quantity: "1" },
    );
    await s.ship(bike, second.lotId, "1", "Pedal Shop");
    return { s, steel, frame, bike, heat, other, first, second, untracked };
  }

  it("follows lots up and down, through work orders to customers", async () => {
    const { s, heat, other, first, second, untracked } = await built();
    const { down } = await s.get(`/trace/${heat}`);
    expect(
      Object.fromEntries(
        (down.lots as Json[]).map((lot) => [lot.number, lot.depth]),
      ),
    ).toEqual({ "HEAT-1": 0, "FR-1": 1, "BK-1": 2 });
    expect(down.documents).toMatchObject([
      { partnerName: "Pedal Shop", lotId: second.lotId, quantity: "1" },
    ]);
    const end = (down.orders as Json[]).find(
      (order) => order.id === untracked.orderId,
    );
    expect(end).toMatchObject({ item: { tracked: false } });
    expect(down.stopped).toBeNull();

    const { up } = await s.get(`/trace/${second.lotId}`);
    expect(numbers(up.lots)).toEqual(["BK-1", "FR-1", "HEAT-1"]);
    expect((await s.get(`/trace/${other}`)).down.lots).toHaveLength(1);
    const short = await s.get(`/trace/${heat}?direction=down&depth=1`);
    expect(short).toMatchObject({ up: null, down: { stopped: "depth" } });

    const csv = await (
      await s.lots(s.owner, "GET", `/trace/${heat}/csv?direction=down`)
    ).text();
    expect(csv).toContain("BK-1");
    expect(csv).toContain("Pedal Shop");

    // A voided issue takes itself out of the trace.
    await ok(
      await s.at(s.owner, "POST", `${s.documents}/${first.issueId}/void`, {
        reason: "Typed wrong",
      }),
    );
    expect(numbers((await s.get(`/trace/${heat}`)).down.lots)).toEqual([
      "HEAT-1",
    ]);
  });

  it("never names a work order of a hidden project", async () => {
    const { s, heat, first } = await built();
    const member = await addWorkspaceMember(s.workspaceId, "member");
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    await db
      .delete(projectMemberTable)
      .where(eq(projectMemberTable.projectId, s.project.id));
    const { down } = await s.get(`/trace/${heat}`, member);
    expect(numbers(down.lots)).toEqual(["BK-1", "FR-1", "HEAT-1"]);
    for (const order of down.orders as Json[]) {
      expect(order).toMatchObject({ number: null, status: null });
    }
    const csv = await (
      await s.lots(member, "GET", `/trace/${heat}/csv?direction=down`)
    ).text();
    expect(csv).not.toContain(first.orderNumber);
    expect((await s.get(`/lots/${first.lotId}`, member)).workOrder).toBeNull();
  });

  it("recalls everything made from a lot, and lets it go again", async () => {
    const { s, steel, frame, heat, first, second } = await built();
    await db
      .insert(lotSettingsTable)
      .values({ workspaceId: s.workspaceId, recallProjectId: s.project.id });
    const preview = await s.send("/recalls/preview", { lotIds: [heat] });
    expect(preview.totals).toMatchObject({ lots: 3, shipped: 1 });
    expect(preview.partners).toEqual([{ name: "Pedal Shop", lots: 1 }]);
    expect(await statusOf(heat)).toBe("available");

    const key = { idempotencyKey: "recall-once-only" };
    const body = {
      lotIds: [heat],
      title: "Brittle steel",
      reason: "Failed the tensile test",
      ...key,
    };
    const opened = await s.send("/recalls", body);
    expect(opened.taskCreated).toBe(true);
    expect((await s.send("/recalls", body)).id).toBe(opened.id);
    for (const lotId of [heat, first.lotId, second.lotId]) {
      expect(await statusOf(lotId)).toBe("on_hold");
    }
    const recall = await s.get(`/recalls/${opened.id}`);
    expect(recall).toMatchObject({
      status: "open",
      held: 3,
      newLots: 0,
      task: { title: expect.stringContaining("Brittle steel") },
      partners: [{ name: "Pedal Shop", lots: 1 }],
    });
    expect((recall.lots as Json[]).filter((lot) => lot.root)).toHaveLength(1);
    expect((await s.get(`/lots/${heat}`)).recalls).toMatchObject([
      { number: opened.number, status: "open" },
    ]);

    // Somebody frees one lot by hand and builds on: the recall notices.
    const [hold] = (await s.get(`/lots/${heat}`)).holds as Json[];
    await s.send(`/lots/${heat}/holds/${hold?.id}/release`);
    await s.make([{ itemId: steel, lotId: heat, quantity: "1" }], {
      itemId: frame,
      number: "FR-2",
      quantity: "1",
    });
    expect((await s.get(`/recalls/${opened.id}`)).newLots).toBe(1);
    expect(await s.send(`/recalls/${opened.id}/look-again`)).toEqual({
      lots: 1,
    });
    expect(await s.send(`/recalls/${opened.id}/look-again`)).toEqual({
      lots: 0,
    });
    expect(await s.send(`/recalls/${opened.id}/hold`)).toEqual({ lots: 1 });
    expect((await s.get(`/recalls/${opened.id}`)).held).toBe(4);
    const csv = await (
      await s.lots(s.owner, "GET", `/recalls/${opened.id}/csv`)
    ).text();
    for (const text of ["HEAT-1", "FR-2", "Pedal Shop"]) {
      expect(csv).toContain(text);
    }

    // A hold of somebody else's survives the end of the recall.
    await s.send(`/lots/${first.lotId}/hold`, { reason: "Scratched" });
    const closed = await s.send(`/recalls/${opened.id}/close`, {
      release: true,
      note: "All back",
    });
    expect(closed).toMatchObject({ status: "closed", held: 0 });
    expect(await statusOf(heat)).toBe("available");
    expect(await statusOf(first.lotId)).toBe("on_hold");
    expect(
      (
        await s.lots(s.owner, "POST", `/recalls/${opened.id}/close`, {
          release: true,
        })
      ).status,
    ).toBe(409);
    expect((await s.send(`/recalls/${opened.id}/reopen`)).status).toBe("open");
    expect(await steps(opened.id)).toEqual(
      expect.arrayContaining(["created", "lots_added", "closed", "reopened"]),
    );
    await settleAuditWrites();
    const audit = await db
      .select({ action: auditLogTable.action })
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.workspaceId, s.workspaceId),
          inArray(auditLogTable.action, [
            "lot.recall_opened",
            "lot.recall_closed",
          ]),
        ),
      );
    expect(audit.map((entry) => entry.action).sort()).toEqual([
      "lot.recall_closed",
      "lot.recall_opened",
    ]);
  });

  it("opens a recall without holds or a task, and lists it", async () => {
    const { s, heat } = await built();
    const opened = await s.send("/recalls", {
      lotIds: [heat],
      title: "Just looking",
      reason: "Not sure yet",
      hold: false,
      projectId: null,
    });
    expect(opened.taskCreated).toBe(false);
    expect(await statusOf(heat)).toBe("available");
    expect((await s.get("/recalls?q=looking")).recalls).toMatchObject([
      { number: opened.number, lots: 3, held: 0 },
    ]);
    expect((await s.get("/recalls?status=closed")).recalls).toEqual([]);
    const renamed = await ok(
      await s.lots(s.owner, "PATCH", `/recalls/${opened.id}`, {
        title: "Brittle",
      }),
    );
    expect(renamed.title).toBe("Brittle");
  });
});

describe("the lots an NCR names", () => {
  const issuePath = (s: Awaited<ReturnType<typeof scene>>) =>
    `/quality/workspace/${s.workspaceId}/issues`;

  it("holds them until the material is decided", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const a = await s.receive(itemId, "A", "10");
    const b = await s.receive(itemId, "B", "10");
    const created = await ok(
      await s.at(s.owner, "POST", issuePath(s), {
        projectId: s.project.id,
        title: "Cracks",
        severity: "major",
        source: "internal",
        lines: [
          { description: "Cracked", lotId: a },
          { description: "Part of it", lotId: b, quantity: 2 },
        ],
      }),
    );
    const issue = (created.issue ?? created) as Json;
    const lineOf = (lotId: string) =>
      (issue.lineItems as Json[]).find((line) => line.lotId === lotId) ?? {};
    expect(lineOf(a)).toMatchObject({ itemId, lotOrSerial: "A" });
    expect(lineOf(b)).toMatchObject({ itemId, lotOrSerial: "B" });
    expect(await statusOf(a)).toBe("on_hold");
    expect((await s.get(`/lots/${a}`)).holds).toMatchObject([
      { source: "quality", sourceNumber: issue.number, reason: "Cracked" },
    ]);
    const decide = async (lotId: string, disposition: string) =>
      ok(
        await s.at(
          s.owner,
          "PUT",
          `/quality/issue/${issue.id}/lines/${lineOf(lotId).id}/disposition`,
          { disposition },
        ),
      );
    await decide(a, "use_as_is");
    expect(await statusOf(a)).toBe("available");
    await decide(a, "scrap");
    expect(await statusOf(a)).toBe("rejected");
    // Two of ten are scrap: the batch waits until they are split off.
    await decide(b, "scrap");
    expect(await statusOf(b)).toBe("on_hold");
    const open = await db
      .select()
      .from(lotHoldTable)
      .where(eq(lotHoldTable.lotId, b));
    expect(open).toHaveLength(1);
  });

  it("keeps a reworked lot on hold until the rework is marked done", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const a = await s.receive(itemId, "A", "10");
    const created = await ok(
      await s.at(s.owner, "POST", issuePath(s), {
        projectId: s.project.id,
        title: "Burrs",
        severity: "minor",
        source: "internal",
        lines: [{ description: "Burrs", lotId: a }],
      }),
    );
    const issue = (created.issue ?? created) as Json;
    const line = (issue.lineItems as Json[])[0] ?? {};
    const linePath = `/quality/issue/${issue.id}/lines/${line.id}`;
    const done = (as: User, value: boolean) =>
      s.at(as, "PUT", `${linePath}/rework-done`, { done: value });
    // Only rework or repair is marked done.
    expect((await done(s.owner, true)).status).toBe(409);
    await ok(
      await s.at(s.owner, "PUT", `${linePath}/disposition`, {
        disposition: "rework",
      }),
    );
    expect(await statusOf(a)).toBe("on_hold");
    const preflight = await ok(
      await s.at(s.owner, "GET", `/quality/issue/${issue.id}`),
    );
    expect(
      (preflight.closeFindings as Json[]).map((one) => one.code),
    ).toContain("rework_open");

    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    expect((await done(viewer, true)).status).toBe(403);
    const marked = await ok(await done(s.owner, true));
    expect((marked.lineItems as Json[])[0]?.reworkDoneAt).toBeTruthy();
    expect(await statusOf(a)).toBe("available");

    // Taken back: on hold again; a new decision clears the mark.
    await ok(await done(s.owner, false));
    expect(await statusOf(a)).toBe("on_hold");
    await ok(await done(s.owner, true));
    const changed = await ok(
      await s.at(s.owner, "PUT", `${linePath}/disposition`, {
        disposition: "repair",
      }),
    );
    expect((changed.lineItems as Json[])[0]?.reworkDoneAt).toBeNull();
    expect(await statusOf(a)).toBe("on_hold");
  });

  it("holds a lot only for someone with lot:hold, and else suggests it (P4-3)", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const a = await s.receive(itemId, "A", "10");
    const b = await s.receive(itemId, "B", "10");
    const member = await addWorkspaceMember(s.workspaceId, "member");
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    const created = await ok(
      await s.at(member, "POST", issuePath(s), {
        projectId: s.project.id,
        title: "Cracks",
        severity: "major",
        source: "internal",
        lines: [{ description: "Cracked", lotId: a }],
      }),
    );
    const issue = (created.issue ?? created) as Json;
    // A member writes NCRs but may not hold lots: the hold is only suggested.
    expect(await statusOf(a)).toBe("available");
    expect(await db.$count(lotHoldTable)).toBe(0);
    expect(issue.lineItems[0]).toMatchObject({ holdSuggested: true });
    const holdPath = `/quality/issue/${issue.id}/hold-lots`;
    expect((await s.at(member, "POST", holdPath)).status).toBe(403);
    expect((await s.at(viewer, "POST", holdPath)).status).toBe(403);
    // Another line by the member: suggested too.
    const added = await ok(
      await s.at(member, "POST", `/quality/issue/${issue.id}/lines`, {
        description: "Also cracked",
        lotId: b,
      }),
    );
    expect(
      (added.lineItems as Json[]).map((line) => line.holdSuggested),
    ).toEqual([true, true]);
    expect(await statusOf(b)).toBe("available");

    // Someone who may hold lots applies it, once however often asked.
    const held = await ok(await s.at(s.owner, "POST", holdPath));
    expect(
      (held.lineItems as Json[]).every((line) => !line.holdSuggested),
    ).toBe(true);
    await ok(await s.at(s.owner, "POST", holdPath));
    expect([await statusOf(a), await statusOf(b)]).toEqual([
      "on_hold",
      "on_hold",
    ]);
    expect(await db.$count(lotHoldTable)).toBe(2);
    expect((await s.get(`/lots/${a}`)).holds).toMatchObject([
      { source: "quality", sourceNumber: issue.number },
    ]);
    // The owner names a lot: held at once, nothing to suggest.
    const c = await s.receive(itemId, "C", "10");
    const third = await ok(
      await s.at(s.owner, "POST", `/quality/issue/${issue.id}/lines`, {
        description: "Owner's find",
        lotId: c,
      }),
    );
    expect(await statusOf(c)).toBe("on_hold");
    expect(
      (third.lineItems as Json[]).find((line) => line.lotId === c)
        ?.holdSuggested,
    ).toBe(false);
  });

  it("lets the lot follow the latest decision, but never frees what something else holds (P4-4)", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const a = await s.receive(itemId, "A", "10");
    const make = async (title: string, lotId: string) => {
      const made = await ok(
        await s.at(s.owner, "POST", issuePath(s), {
          projectId: s.project.id,
          title,
          severity: "major",
          source: "internal",
          lines: [{ description: title, lotId }],
        }),
      );
      const issue = (made.issue ?? made) as Json;
      const lineId = issue.lineItems[0].id as string;
      return async (disposition: string) =>
        ok(
          await s.at(
            s.owner,
            "PUT",
            `/quality/issue/${issue.id}/lines/${lineId}/disposition`,
            { disposition },
          ),
        );
    };
    const first = await make("Cracks", a);
    expect(await statusOf(a)).toBe("on_hold");
    await first("scrap");
    expect(await statusOf(a)).toBe("rejected");
    // The board changed its mind: the lot follows.
    await first("use_as_is");
    expect(await statusOf(a)).toBe("available");
    await first("return_to_supplier");
    expect(await statusOf(a)).toBe("rejected");
    await first("pending");
    expect(await statusOf(a)).toBe("on_hold");
    await first("scrap");
    expect(await statusOf(a)).toBe("rejected");

    // A second NCR rejects the same lot: the first changing its mind leaves
    // it rejected; when the second changes too, the lot is free.
    const second = await make("Porosity", a);
    await second("scrap");
    // (Rework would keep its own hold until it is done: see above.)
    await first("use_as_is");
    expect(await statusOf(a)).toBe("rejected");
    await second("use_as_is");
    expect(await statusOf(a)).toBe("available");

    // A hold of its own keeps the lot on hold when the NCR lets go.
    await s.send(`/lots/${a}/hold`, { reason: "Certificate missing" });
    await second("scrap");
    expect(await statusOf(a)).toBe("rejected");
    await second("concession");
    expect(await statusOf(a)).toBe("on_hold");

    // A lot a person rejected stays rejected whatever an NCR decides.
    const b = await s.receive(itemId, "B", "10");
    await s.send(`/lots/${b}/reject`, { reason: "Wrong alloy" });
    const third = await make("Check", b);
    await third("use_as_is");
    expect(await statusOf(b)).toBe("rejected");
  });

  it("tells what an NCR says only to people who may open it", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const held = await s.receive(itemId, "A", "10");
    const scrapped = await s.receive(itemId, "B", "10");
    const created = await ok(
      await s.at(s.owner, "POST", issuePath(s), {
        projectId: s.project.id,
        title: "Cracks",
        severity: "major",
        source: "internal",
        lines: [
          { description: "Secret recipe", lotId: held },
          { description: "Secret recipe", lotId: scrapped },
        ],
      }),
    );
    const issue = (created.issue ?? created) as Json;
    const line = (issue.lineItems as Json[]).find(
      (entry) => entry.lotId === scrapped,
    );
    await ok(
      await s.at(
        s.owner,
        "PUT",
        `/quality/issue/${issue.id}/lines/${line?.id}/disposition`,
        { disposition: "scrap" },
      ),
    );
    const member = await addWorkspaceMember(s.workspaceId, "member");
    const holdOf = async (as: User) =>
      (await s.get(`/lots/${held}`, as)).holds[0];
    expect(await holdOf(member)).toMatchObject({ reason: "Secret recipe" });

    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    await db
      .delete(projectMemberTable)
      .where(eq(projectMemberTable.projectId, s.project.id));
    expect(await holdOf(member)).toMatchObject({
      source: "quality",
      sourceId: null,
      sourceNumber: null,
      reason: null,
    });
    // The history is one text for all, so it never repeats the NCR's.
    for (const [lotId, action] of [
      [held, "held"],
      [scrapped, "rejected"],
    ]) {
      const { events } = await ok(
        await s.at(
          member,
          "GET",
          `/workspace/${s.workspaceId}/records/inventory_lot/${lotId}/history`,
        ),
      );
      expect(JSON.stringify(events)).not.toContain("Secret recipe");
      expect(
        (events as Json[]).find((event) => event.action === action)?.changes,
      ).toMatchObject({ source: "quality" });
    }
  });

  it("wants a lot that exists, of the same item, from someone who may see it", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const other = await s.item("OTHER");
    const lotId = await s.receive(itemId, "A", "10");
    const write = (line: Json, as: User = s.owner) =>
      s.at(as, "POST", issuePath(s), {
        projectId: s.project.id,
        title: "Cracks",
        severity: "minor",
        source: "internal",
        lines: [{ description: "It", ...line }],
      });
    expect((await write({ lotId: "nope" })).status).toBe(404);
    expect((await write({ lotId, itemId: other })).status).toBe(400);
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "lots"),
        ),
      );
    expect((await write({ lotId })).status).toBe(403);
    expect(await statusOf(lotId)).toBe("available");
    await ok(await write({ lotOrSerial: "typed" }));
  });
});

describe("lots that expire soon", () => {
  it("tells the right people once, and again after the date moves", async () => {
    const s = await scene();
    const itemId = await s.item("GLUE");
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    const soon = await s.receive(itemId, "SOON", "5", { expiresOn: inDays(3) });
    await s.receive(itemId, "LATER", "5", { expiresOn: inDays(300) });
    const gone = await s.receive(itemId, "GONE", "5", { expiresOn: inDays(3) });
    await s.ship(itemId, gone, "5", "Buyer");
    const noon = new Date();
    noon.setUTCHours(12, 0, 0, 0);
    const early = new Date(noon);
    early.setUTCHours(3);
    expect(await tellAboutExpiringLots(early)).toMatchObject({ lots: 0 });
    expect(await tellAboutExpiringLots(noon)).toEqual({
      degraded: false,
      lots: 1,
      notified: 1,
    });
    expect(await tellAboutExpiringLots(noon)).toMatchObject({ lots: 0 });
    const notices = await db
      .select()
      .from(notificationTable)
      .where(eq(notificationTable.type, "lots_expiring"));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      userId: s.owner.id,
      eventData: { lotId: soon, lotNumber: "SOON", count: 1 },
    });
    expect(notices.some((notice) => notice.userId === viewer.id)).toBe(false);

    await ok(
      await s.lots(s.owner, "PATCH", `/lots/${soon}`, {
        expiresOn: inDays(4),
        reason: "Typed wrong",
      }),
    );
    const tomorrow = new Date(noon.getTime() + 86_400_000);
    expect(await tellAboutExpiringLots(tomorrow)).toMatchObject({ lots: 1 });
  });
});

describe("search and the scanner", () => {
  it("finds a lot by its number in both", async () => {
    const s = await scene();
    const itemId = await s.item("STEEL");
    const lotId = await s.receive(itemId, "HEAT-77");
    const member = await addWorkspaceMember(s.workspaceId, "member");
    const found = await ok(
      await s.at(
        member,
        "GET",
        `/search?q=HEAT-77&type=all&workspaceId=${s.workspaceId}`,
      ),
    );
    expect(JSON.stringify(found)).toContain(lotId);
    const scanned = await ok(
      await s.at(member, "GET", `/workspace/${s.workspaceId}/scan/heat-77`),
    );
    expect(JSON.stringify(scanned)).toContain(lotId);
  });
});
