import type { User } from "better-auth/types";
import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  auditLogTable,
  inventoryBalanceTable,
  inventoryCountLineTable,
  inventoryCountTable,
  inventoryLedgerTable,
  inventoryLocationTable,
  inventorySettingsTable,
  itemTable,
  registerItemTable,
  siteTable,
  unitTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  postStock,
  type StockEntry,
} from "../../apps/api/src/inventory/ledger";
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

// Stock counts (apps/api/src/inventory-count): the freeze, blind counting,
// results against stock that keeps moving, posting only the differences and
// only once, approval, CSV, and the reads of the floor Scan page.

// biome-ignore lint/suspicious/noExplicitAny: response bodies under test
type Json = any;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const member = (await addWorkspaceMember(workspaceId, "member")) as User;
  const viewer = (await addWorkspaceMember(workspaceId, "viewer")) as User;
  const guest = (await addWorkspaceMember(workspaceId, "guest")) as User;
  // A role that may only count: no stock:read at all.
  await db.insert(workspaceRoleTable).values({
    workspaceId,
    role: "counter",
    permission: JSON.stringify({ workspace: ["read"], stock: ["count"] }),
  });
  const counter = (await addWorkspaceMember(workspaceId, "counter")) as User;
  if (appOn) {
    await db.insert(workspaceAppTable).values({
      workspaceId,
      appKey: "inventory",
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const [unit] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const item = async (
    number: string,
    values: Partial<typeof itemTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: `Name of ${number}`,
        unitId: unit?.id ?? "",
        tracking: "quantity",
        ...values,
      })
      .returning();
    return row?.id ?? "";
  };
  const bin = async (
    code: string,
    options: Partial<typeof inventoryLocationTable.$inferInsert> = {},
    parentId: string | null = null,
  ) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({
        workspaceId,
        kind: "location",
        name: `Shelf ${code}`,
        code,
        parentId,
      })
      .returning();
    const id = row?.id ?? "";
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: id, workspaceId, siteId, ...options });
    return id;
  };
  const post = (
    entries: (Pick<StockEntry, "itemId" | "binId" | "quantity"> & {
      entryType?: StockEntry["entryType"];
    })[],
  ) =>
    withSafePosting(
      {
        workspaceId,
        userId: owner.id,
        scope: "test.stock",
        recordType: "test",
        recordId: "t1",
        lock: async () => ({}),
      },
      (_row, context) =>
        postStock(context, {
          workspaceId,
          userId: owner.id,
          postingDate: "2026-12-10",
          shortStock: "refuse",
          entries: entries.map((entry) => ({
            siteId,
            entryType: "receipt" as const,
            ...entry,
          })),
        }),
    );
  const onHand = async (itemId: string, binId: string | null) => {
    const [row] = await db
      .select({ onHand: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(
        and(
          eq(inventoryBalanceTable.itemId, itemId),
          eq(inventoryBalanceTable.binKey, binId ?? ""),
        ),
      );
    return addDecimal(row?.onHand ?? "0", "0");
  };

  const { app } = createApp();
  const raw = (
    as: User | typeof owner,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as as User);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const request = (
    as: User | typeof owner,
    method: string,
    path: string,
    body?: unknown,
    workspaceOf = workspaceId,
  ) => raw(as, method, `/inventory/${workspaceOf}${path}`, body);
  const ok = async (
    as: User | typeof owner,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Json> => {
    const response = await request(as, method, path, body);
    if (response.status !== 200) {
      throw new Error(
        `${method} ${path}: ${response.status} ${await response.text()}`,
      );
    }
    return response.json();
  };
  /** A started count. */
  const started = async (body: Json = {}) => {
    const count = await ok(owner, "POST", "/counts", { siteId, ...body });
    return ok(owner, "POST", `/counts/${count.id}/start`);
  };
  const enter = (
    countId: string,
    itemId: string,
    binId: string | null,
    quantity: string,
    extra: Json = {},
  ) =>
    request(member, "POST", `/counts/${countId}/entries`, {
      itemId,
      binId,
      quantity,
      ...extra,
    });
  const lines = async (countId: string, as: User | typeof owner = owner) =>
    (await ok(as, "GET", `/counts/${countId}/lines`)).lines as Json[];
  return {
    owner,
    member,
    viewer,
    guest,
    counter,
    workspaceId,
    siteId,
    item,
    bin,
    post,
    onHand,
    request,
    raw,
    ok,
    started,
    enter,
    lines,
  };
}
type Scene = Awaited<ReturnType<typeof scene>>;

const ledgerOf = (countId: string) =>
  db
    .select({
      quantity: inventoryLedgerTable.quantity,
      entryType: inventoryLedgerTable.entryType,
    })
    .from(inventoryLedgerTable)
    .where(eq(inventoryLedgerTable.countId, countId));

async function confirmAndPost(s: Scene, countId: string) {
  await s.ok(s.owner, "POST", `/counts/${countId}/confirm`, {
    acknowledgedWarnings: ["uncounted_lines"],
  });
  return s.ok(s.owner, "POST", `/counts/${countId}/post`, {});
}

describe("a stock count", () => {
  it("lists what is in scope, books only the differences and leaves the rest alone", async () => {
    const s = await scene();
    const bolt = await s.item("BOLT");
    const nut = await s.item("NUT");
    const gone = await s.item("GONE");
    const a = await s.bin("A");
    const a1 = await s.bin("A-1", {}, a);
    const b = await s.bin("B");
    await s.post([
      { itemId: bolt, binId: a1, quantity: "10" },
      { itemId: nut, binId: a, quantity: "5" },
      { itemId: gone, binId: a, quantity: "2" },
      { itemId: bolt, binId: b, quantity: "7" },
    ]);
    const count = await s.started({
      name: "Aisle A",
      scope: { binIds: [a] },
      blind: false,
    });
    expect(count).toMatchObject({
      status: "counting",
      number: "CT-00001",
      progress: { lines: 3, counted: 0 },
    });
    // The bin below A is included; B is not.
    expect(
      (await s.lines(count.id)).map((line) => [
        line.bin.code,
        line.item.number,
      ]),
    ).toEqual([
      ["A", "GONE"],
      ["A", "NUT"],
      ["A-1", "BOLT"],
    ]);

    expect((await s.enter(count.id, bolt, a1, "8")).status).toBe(200);
    expect((await s.enter(count.id, nut, a, "5")).status).toBe(200);
    // GONE is never counted: its stock must stay.
    const warned = await s.request(
      s.owner,
      "POST",
      `/counts/${count.id}/confirm`,
      {},
    );
    expect(warned.status).toBe(409);
    expect((await warned.json()).problems[0]).toMatchObject({
      code: "uncounted_lines",
      values: { count: 1 },
    });
    const posted = await confirmAndPost(s, count.id);
    expect(posted).toMatchObject({
      status: "posted",
      progress: { different: 1 },
    });
    expect(await s.onHand(bolt, a1)).toBe("8");
    expect(await s.onHand(nut, a)).toBe("5");
    expect(await s.onHand(gone, a)).toBe("2");
    expect(await s.onHand(bolt, b)).toBe("7");
    const written = await ledgerOf(count.id);
    expect(written).toHaveLength(1);
    expect(written[0]?.entryType).toBe("count_out");
    expect(addDecimal(written[0]?.quantity ?? "0", "0")).toBe("-2");
  });

  it("neither loses nor counts twice what moved after the freeze", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    const b = await s.bin("B");
    await s.post([{ itemId: item, binId: a, quantity: "100" }]);
    const count = await s.started({ scope: { binIds: [a] }, blind: false });

    // 30 leave A before the shelf is counted.
    await s.post([
      { itemId: item, binId: a, quantity: "-30", entryType: "move_out" },
      { itemId: item, binId: b, quantity: "30", entryType: "move_in" },
    ]);
    // 68 on the shelf: the books say 70, so two are missing.
    const { line } = await (await s.enter(count.id, item, a, "68")).json();
    expect(line).toMatchObject({
      systemQuantity: "100",
      expectedQuantity: "70",
      difference: "-2",
    });
    // 10 more leave after the shelf is counted, before posting.
    await s.post([
      { itemId: item, binId: a, quantity: "-10", entryType: "shipment" },
    ]);
    await confirmAndPost(s, count.id);
    // 100 - 30 - 10 - 2, not the 68 that were counted.
    expect(await s.onHand(item, a)).toBe("58");
    expect(await s.onHand(item, b)).toBe("30");
  });

  it("stays right while stock moves at the very moment it is counted", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "100" }]);
    const count = await s.started({ blind: false });
    await Promise.all([
      s.post([
        { itemId: item, binId: a, quantity: "-30", entryType: "shipment" },
      ]),
      s.enter(count.id, item, a, "70"),
    ]);
    const [line] = await s.lines(count.id);
    // Whichever came first, the books that were read are the ones it names.
    const expected = line.expectedQuantity as string;
    expect(["100", "70"]).toContain(expected);
    await confirmAndPost(s, count.id);
    expect(await s.onHand(item, a)).toBe(expected === "70" ? "70" : "40");
  });

  it("posts once, also when pressed twice or by two people at once", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "10" }]);
    const count = await s.started({ blind: false });
    await s.enter(count.id, item, a, "7");
    await s.ok(s.owner, "POST", `/counts/${count.id}/confirm`, {});
    const key = "press-1-of-this-count";
    const post = (idempotencyKey?: string) =>
      s.request(s.owner, "POST", `/counts/${count.id}/post`, {
        idempotencyKey,
      });
    const answers = await Promise.all([post(key), post(key), post(), post()]);
    const codes = answers.map((answer) => answer.status);
    expect(codes).toContain(200);
    expect(codes.every((code) => code === 200 || code === 409)).toBe(true);
    expect(await s.onHand(item, a)).toBe("7");
    expect(await ledgerOf(count.id)).toHaveLength(1);
    // Once more, much later.
    expect((await post()).status).toBe(409);
    expect(await ledgerOf(count.id)).toHaveLength(1);
  });

  it("refuses a second result until the person chooses to add or replace", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const other = await s.item("P-2");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "10" }]);
    const count = await s.started();
    expect((await s.enter(count.id, item, a, "4")).status).toBe(200);
    const again = await s.enter(count.id, item, a, "6");
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({
      code: "ALREADY_COUNTED",
      countedQuantity: "4",
      countedBy: { id: s.member.id },
    });
    const added = await s.enter(count.id, item, a, "6", { mode: "add" });
    expect((await added.json()).line.countedQuantity).toBe("10");
    const replaced = await s.enter(count.id, item, a, "3", { mode: "replace" });
    expect((await replaced.json()).line.countedQuantity).toBe("3");
    // The same submission sent twice (a tap repeated on bad wifi) adds once.
    const key = { mode: "add", idempotencyKey: "entry-key-1" };
    await s.enter(count.id, item, a, "1", key);
    await s.enter(count.id, item, a, "1", key);
    expect((await s.lines(count.id))[0].countedQuantity).toBe("4");
    // Two people counting the same place at once: one of them is asked.
    const both = await Promise.all([
      s.enter(count.id, other, a, "1"),
      s.enter(count.id, other, a, "2"),
    ]);
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409]);
    // A line edit built on an old result is refused.
    const line = (await s.lines(count.id)).find(
      (row) => row.item.number === "P-1",
    );
    const stale = await s.request(
      s.member,
      "PATCH",
      `/counts/${count.id}/lines/${line.id}`,
      { quantity: "9", previous: "3" },
    );
    expect(stale.status).toBe(409);
  });

  it("adds to a result only while the stock it was counted against stands", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "48" }]);
    const count = await s.started();
    expect((await s.enter(count.id, item, a, "46")).status).toBe(200);
    // 5 leave the shelf before the 2 in the second box are found. Counting
    // 48 against the 43 left in the books would invent 5.
    await s.post([{ itemId: item, binId: a, quantity: "-5" }]);
    const refused = await s.enter(count.id, item, a, "2", { mode: "add" });
    expect(refused.status).toBe(409);
    const answer = await refused.text();
    expect(answer).toContain("Stock moved here since the first result");
    expect(withoutIds(answer)).not.toMatch(/43|48/);
    expect((await s.lines(count.id))[0].countedQuantity).toBe("46");
    // Counted again as a whole, it is compared with the books of now.
    const whole = await s.enter(count.id, item, a, "43", { mode: "replace" });
    expect(whole.status).toBe(200);
  });

  it("adds an item found on the shelf, inside the scope only", async () => {
    const s = await scene();
    const listed = await s.item("P-1");
    const stray = await s.item("P-2");
    const service = await s.item("S-1", { kind: "service", tracking: "none" });
    const a = await s.bin("A");
    const b = await s.bin("B");
    const off = await s.bin("OFF", { active: false });
    await s.post([{ itemId: listed, binId: a, quantity: "1" }]);
    const count = await s.started({
      scope: { binIds: [a, off] },
      blind: false,
    });
    const found = await (await s.enter(count.id, stray, a, "3")).json();
    expect(found).toMatchObject({
      added: true,
      line: { found: true, systemQuantity: "0", difference: "3" },
    });
    expect((await s.enter(count.id, stray, b, "3")).status).toBe(400);
    expect((await s.enter(count.id, stray, off, "3")).status).toBe(400);
    expect((await s.enter(count.id, service, a, "3")).status).toBe(400);
    // Only an added line can be taken off again.
    const original = (await s.lines(count.id)).find((line) => !line.found);
    const kept = await s.request(
      s.member,
      "DELETE",
      `/counts/${count.id}/lines/${original.id}`,
    );
    expect(kept.status).toBe(409);
    await s.enter(count.id, listed, a, "1");
    await confirmAndPost(s, count.id);
    expect(await s.onHand(stray, a)).toBe("3");
  });

  it("never lets two open counts cover the same place", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "1" }]);
    const first = await s.started();
    const second = await s.ok(s.owner, "POST", "/counts", {
      siteId: s.siteId,
      scope: { itemIds: [item] },
    });
    const refused = await s.request(
      s.owner,
      "POST",
      `/counts/${second.id}/start`,
    );
    expect(refused.status).toBe(422);
    expect((await refused.json()).problems[0].code).toBe("count_overlap");
    await s.ok(s.owner, "POST", `/counts/${first.id}/cancel`);
    await s.ok(s.owner, "POST", `/counts/${second.id}/start`);
    expect(await ledgerOf(first.id)).toHaveLength(0);
  });

  it("reopens for a recount and forgets the named results only", async () => {
    const s = await scene();
    const one = await s.item("P-1");
    const two = await s.item("P-2");
    const a = await s.bin("A");
    await s.post([
      { itemId: one, binId: a, quantity: "10" },
      { itemId: two, binId: a, quantity: "10" },
    ]);
    const count = await s.started({ blind: false });
    await s.enter(count.id, one, a, "1");
    await s.enter(count.id, two, a, "10");
    await s.ok(s.owner, "POST", `/counts/${count.id}/confirm`, {});
    // Closed for results while it is reviewed.
    const late = await s.enter(count.id, one, a, "9", { mode: "replace" });
    expect(late.status).toBe(409);
    const { lines: suspicious } = await s.ok(
      s.owner,
      "GET",
      `/counts/${count.id}/lines?view=different`,
    );
    expect(suspicious).toHaveLength(1);
    await s.ok(s.owner, "POST", `/counts/${count.id}/reopen`, {
      recountLineIds: [suspicious[0].id],
    });
    const rows = await s.lines(count.id);
    expect(rows.map((line) => line.countedQuantity)).toEqual([null, "10"]);
    await s.enter(count.id, one, a, "9");
    await confirmAndPost(s, count.id);
    expect(await s.onHand(one, a)).toBe("9");
  });

  it("says what is short instead of posting below zero", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "10" }]);
    const count = await s.started({ blind: false });
    await s.enter(count.id, item, a, "4");
    // Eight leave after counting: only two are left to take six from.
    await s.post([
      { itemId: item, binId: a, quantity: "-8", entryType: "shipment" },
    ]);
    await s.ok(s.owner, "POST", `/counts/${count.id}/confirm`, {});
    const refused = await s.request(
      s.owner,
      "POST",
      `/counts/${count.id}/post`,
      {},
    );
    expect(refused.status).toBe(422);
    expect((await refused.json()).problems[0].code).toBe("negative_stock");
    expect(await s.onHand(item, a)).toBe("2");
    expect((await s.ok(s.owner, "GET", `/counts/${count.id}`)).status).toBe(
      "confirmed",
    );
  });

  it("writes its history and the audit log without quantities", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "43210" }]);
    const count = await s.started({ blind: false });
    await s.enter(count.id, item, a, "12345");
    await confirmAndPost(s, count.id);
    const secrets = /43210|12345|30865/;
    const history = await (
      await s.raw(
        s.owner,
        "GET",
        `/workspace/${s.workspaceId}/records/inventory_count/${count.id}/history`,
      )
    ).json();
    expect(history.events.map((event: Json) => event.action)).toEqual(
      expect.arrayContaining(["created", "started", "confirmed", "posted"]),
    );
    expect(
      JSON.stringify(history.events.map((event: Json) => event.changes)),
    ).not.toMatch(secrets);
    await vi.waitFor(
      async () => {
        const [entry] = await db
          .select()
          .from(auditLogTable)
          .where(eq(auditLogTable.action, "inventory.count_posted"));
        expect(entry).toBeDefined();
        expect(JSON.stringify(entry?.metadata)).not.toMatch(secrets);
      },
      { timeout: 5_000 },
    );
  });

  it("deletes drafts only", async () => {
    const s = await scene();
    const draft = await s.ok(s.owner, "POST", "/counts", { siteId: s.siteId });
    const item = await s.item("P-1");
    await s.post([{ itemId: item, binId: await s.bin("A"), quantity: "1" }]);
    const open = await s.started();
    const kept = await s.request(s.owner, "DELETE", `/counts/${open.id}`);
    expect(kept.status).toBe(409);
    await s.ok(s.owner, "DELETE", `/counts/${draft.id}`);
    const gone = await s.request(s.owner, "GET", `/counts/${draft.id}`);
    expect(gone.status).toBe(404);
  });

  it("keeps every balance equal to its ledger", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "10" }]);
    const count = await s.started();
    await s.enter(count.id, item, a, "12");
    await confirmAndPost(s, count.id);
    const [row] = await db
      .select({
        total: sql<string>`sum(${inventoryLedgerTable.quantity})::text`,
      })
      .from(inventoryLedgerTable)
      .where(eq(inventoryLedgerTable.itemId, item));
    expect(addDecimal(row?.total ?? "0", "0")).toBe("12");
    expect(await s.onHand(item, a)).toBe("12");
    const [line] = await db
      .select({ entry: inventoryCountLineTable.ledgerEntryId })
      .from(inventoryCountLineTable)
      .where(eq(inventoryCountLineTable.countId, count.id));
    expect(line?.entry).toBeTruthy();
    const [bin] = await db
      .select({ at: inventoryLocationTable.lastCountedAt })
      .from(inventoryLocationTable)
      .where(eq(inventoryLocationTable.registerItemId, a));
    expect(bin?.at).toBeInstanceOf(Date);
  });
});

describe("a blind count", () => {
  /** A number nothing else in the data holds, so any trace of it is a leak. */
  const SECRET = "71930";

  it("shows what the books expect to nobody who counts, in any answer", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: SECRET }]);
    const count = await s.started();
    // A manager, who may post counts, still sees it while people count.
    expect(count.expectedVisible).toBe(true);
    expect((await s.lines(count.id, s.owner))[0].systemQuantity).toBe(SECRET);
    expect(
      (await s.ok(s.counter, "GET", `/counts/${count.id}`)).expectedVisible,
    ).toBe(false);

    const seen: string[] = [];
    const take = async (
      as: User | typeof s.owner,
      method: string,
      path: string,
      body?: unknown,
    ) => {
      const response = await s.request(as, method, path, body);
      const text = await response.text();
      seen.push(`${method} ${path}: ${text}`);
      return { status: response.status, text };
    };
    const path = `/counts/${count.id}`;
    const [line] = await s.lines(count.id, s.counter);
    for (const as of [s.counter, s.member]) {
      await take(as, "GET", "/counts");
      await take(as, "GET", path);
      await take(as, "GET", `${path}/lines`);
      const different = await take(as, "GET", `${path}/lines?view=different`);
      expect(different.status).toBe(403);
      const file = await take(as, "GET", `${path}/export`);
      expect(file.status).toBe(200);
      expect(file.text).not.toMatch(/expected|difference/);
    }
    for (const as of [s.counter, s.member]) {
      await take(as, "GET", "/scan?code=P-1");
      await take(as, "GET", `/scan/bins/${a}`);
      await take(as, "GET", `/scan/items/${item}`);
    }
    const result = { itemId: item, binId: a };
    await take(s.counter, "POST", `${path}/entries`, {
      ...result,
      quantity: "1",
    });
    await take(s.counter, "POST", `${path}/entries`, {
      ...result,
      quantity: "2",
    });
    await take(s.counter, "PATCH", `${path}/lines/${line.id}`, {
      quantity: "3",
      previous: "1",
    });
    await take(s.counter, "POST", `${path}/import`, {
      csv: "bin,item,counted\nA,P-1,9999999\nA,NOPE,2",
      dryRun: true,
    });
    const confirm = await take(s.counter, "POST", `${path}/confirm`, {});
    expect(confirm.status).toBe(200);
    // Confirmed: still hidden from counters.
    for (const as of [s.counter, s.member]) {
      await take(as, "GET", path);
      await take(as, "GET", `${path}/lines`);
      await take(as, "GET", `${path}/export`);
      const post = await take(as, "POST", `${path}/post`, {});
      expect(post.status).toBe(403);
    }
    for (const text of seen) {
      expect(text).not.toContain(SECRET);
      // 3 - 71930: the difference would tell the same.
      expect(withoutIds(text)).not.toContain("71927");
    }
    // Shown to whoever may post it, for the review.
    const [review] = await s.lines(count.id, s.owner);
    expect(review).toMatchObject({
      expectedQuantity: SECRET,
      difference: "-71927",
    });
    // Posted: an ordinary movement, for people who may read stock.
    await s.ok(s.owner, "POST", `${path}/post`, {});
    expect((await s.lines(count.id, s.viewer))[0].difference).toBe("-71927");
    expect((await s.lines(count.id, s.counter))[0].difference).toBeNull();
  });

  it("shows the expected quantity of an open count to people who may read stock", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: SECRET }]);
    const count = await s.started({ blind: false });
    expect((await s.lines(count.id, s.viewer))[0].systemQuantity).toBe(SECRET);
    expect((await s.lines(count.id, s.counter))[0].systemQuantity).toBeNull();
    const file = await s.request(
      s.counter,
      "GET",
      `/counts/${count.id}/export`,
    );
    expect(await file.text()).not.toContain(SECRET);
  });
});

describe("count sheets", () => {
  it("imports results counted on paper against the books of that moment", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const other = await s.item("P-2");
    const a = await s.bin("A");
    await s.post([
      { itemId: item, binId: a, quantity: "50" },
      { itemId: other, binId: a, quantity: "5" },
    ]);
    const count = await s.started({ blind: false });
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The database's clock, as on the ledger rows.
    const clock = await db.execute(
      sql`select to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at`,
    );
    const countedAt = String(clock.rows[0]?.at);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Ten leave after the paper count, before the sheet is typed in.
    await s.post([
      { itemId: item, binId: a, quantity: "-10", entryType: "shipment" },
    ]);
    const sheet = {
      csv: "bin,item,counted,note\nA,P-1,49,one missing\nA,P-2,,\n",
      countedAt,
    };
    const path = `/counts/${count.id}/import`;
    const dry = await s.ok(s.owner, "POST", path, { ...sheet, dryRun: true });
    expect(dry.committed).toBe(false);
    expect((await s.lines(count.id))[0].countedQuantity).toBeNull();
    await s.ok(s.owner, "POST", path, sheet);
    const [line, untouched] = await s.lines(count.id);
    expect(line).toMatchObject({
      countedQuantity: "49",
      expectedQuantity: "50",
      difference: "-1",
      note: "one missing",
    });
    expect(untouched.countedQuantity).toBeNull();
    await confirmAndPost(s, count.id);
    expect(await s.onHand(item, a)).toBe("39");
    expect(await s.onHand(other, a)).toBe("5");
  });

  it("writes nothing of a file with a problem, and refuses a wrong time", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "5" }]);
    const count = await s.started();
    const path = `/counts/${count.id}/import`;
    const report = await s.ok(s.member, "POST", path, {
      csv: "bin,item,counted\nA,P-1,4\nZ,P-1,-2",
    });
    expect(report.committed).toBe(false);
    expect((await s.lines(count.id))[0].countedQuantity).toBeNull();
    for (const countedAt of [
      "2020-01-01T00:00:00Z",
      new Date(Date.now() + 3_600_000).toISOString(),
    ]) {
      const refused = await s.request(s.member, "POST", path, {
        csv: "bin,item,counted\nA,P-1,4",
        countedAt,
      });
      expect(refused.status).toBe(400);
    }
  });

  it("exports a sheet that imports back", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "5" }]);
    const count = await s.started({ blind: false });
    await s.enter(count.id, item, a, "4");
    const csv = await (
      await s.request(s.owner, "GET", `/counts/${count.id}/export`)
    ).text();
    expect(csv).toMatch(/"A","P-1",".*","Name of P-1","","EA","4","","5","-1"/);
    const report = await s.ok(s.owner, "POST", `/counts/${count.id}/import`, {
      csv,
    });
    expect(report.committed).toBe(true);
  });
});

describe("approval", () => {
  async function covered() {
    const s = await scene();
    const itemId = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId, binId: a, quantity: "10" }]);
    const approver = (await addWorkspaceMember(s.workspaceId, "admin")) as User;
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspaceId,
      recordType: "inventory_count",
      name: "Stock controllers",
      approverUserIds: [approver.id],
    });
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const confirmed = async (quantity: string) => {
      const count = await s.started({ blind: false });
      await s.enter(count.id, itemId, a, quantity);
      await s.ok(s.owner, "POST", `/counts/${count.id}/confirm`, {});
      return count.id as string;
    };
    const decide = async (countId: string, decision: string) => {
      const count = await s.ok(s.owner, "GET", `/counts/${countId}`);
      const [row] = await db
        .select({ requestId: inventoryCountTable.approvalRequestId })
        .from(inventoryCountTable)
        .where(eq(inventoryCountTable.id, countId));
      const response = await s.raw(
        approver,
        "POST",
        `/task-approval/task/${count.approval.taskId}/decision`,
        { requestId: row?.requestId, decision, comment: "Looked at it" },
      );
      expect([response.status, await response.text()]).toEqual([
        200,
        expect.any(String),
      ]);
    };
    const statusIs = (countId: string, status: string) =>
      vi.waitFor(
        async () => {
          const [row] = await db
            .select({ status: inventoryCountTable.status })
            .from(inventoryCountTable)
            .where(eq(inventoryCountTable.id, countId));
          expect(row?.status).toBe(status);
        },
        { timeout: 5_000 },
      );
    const useProject = () =>
      db.insert(inventorySettingsTable).values({
        workspaceId: s.workspaceId,
        approvalProjectId: project.id,
      });
    return { ...s, itemId, a, confirmed, decide, statusIs, useProject };
  }

  it("asks first, posts once approved, and only then changes stock", async () => {
    const s = await covered();
    const countId = await s.confirmed("7");
    const path = `/counts/${countId}/post`;
    const unset = await s.request(s.owner, "POST", path, {});
    expect(unset.status).toBe(422);
    expect((await unset.json()).code).toBe("APPROVAL_PROJECT_REQUIRED");
    await s.useProject();
    const waiting = await s.ok(s.owner, "POST", path, {});
    expect(waiting).toMatchObject({
      status: "in_approval",
      approval: { status: "pending" },
    });
    expect(await s.onHand(s.itemId, s.a)).toBe("10");
    // It can't be posted around the approval.
    expect((await s.request(s.owner, "POST", path, {})).status).toBe(409);
    await s.decide(countId, "approved");
    await s.statusIs(countId, "posted");
    expect(await s.onHand(s.itemId, s.a)).toBe("7");
    expect(await ledgerOf(countId)).toHaveLength(1);
  });

  it("goes back to review when refused, and asks again after a recount", async () => {
    const s = await covered();
    await s.useProject();
    const countId = await s.confirmed("7");
    const path = `/counts/${countId}`;
    await s.ok(s.owner, "POST", `${path}/post`, {});
    await s.decide(countId, "changes_requested");
    await s.statusIs(countId, "confirmed");
    expect(await s.onHand(s.itemId, s.a)).toBe("10");
    await s.ok(s.owner, "POST", `${path}/post`, {});
    // Reopened while it waits: the request is withdrawn with it.
    await s.ok(s.owner, "POST", `${path}/reopen`, {});
    await s.enter(countId, s.itemId, s.a, "8", { mode: "replace" });
    await s.ok(s.owner, "POST", `${path}/confirm`, {});
    const again = await s.ok(s.owner, "POST", `${path}/post`, {});
    expect(again.status).toBe("in_approval");
    await s.decide(countId, "approved");
    await s.statusIs(countId, "posted");
    expect(await s.onHand(s.itemId, s.a)).toBe("8");
  });

  it("posts a count without differences without asking", async () => {
    const s = await covered();
    const countId = await s.confirmed("10");
    const posted = await s.ok(s.owner, "POST", `/counts/${countId}/post`, {});
    expect(posted.status).toBe("posted");
    expect(await ledgerOf(countId)).toHaveLength(0);
  });
});

describe("who may do what", () => {
  it("refuses a guest, another workspace, a viewer's writes and the app switched off", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "1" }]);
    const count = await s.started();
    const stranger = await createWorkspaceMember({ role: "owner" });
    const [line] = await s.lines(count.id);
    const path = `/counts/${count.id}`;
    const entry = { itemId: item, binId: a, quantity: "1" };
    const routes: [string, string, Json?][] = [
      ["GET", "/counts"],
      ["POST", "/counts", { siteId: s.siteId }],
      ["GET", path],
      ["PATCH", path, { name: "x" }],
      ["DELETE", path],
      ["POST", `${path}/start`],
      ["POST", `${path}/confirm`, {}],
      ["POST", `${path}/reopen`, {}],
      ["POST", `${path}/post`, {}],
      ["POST", `${path}/cancel`],
      ["GET", `${path}/lines`],
      ["POST", `${path}/entries`, entry],
      ["PATCH", `${path}/lines/${line.id}`, { quantity: "1" }],
      ["DELETE", `${path}/lines/${line.id}`],
      ["GET", `${path}/export`],
      ["POST", `${path}/import`, { csv: "bin,item,counted" }],
      ["GET", "/scan?code=P-1"],
      ["GET", `/scan/bins/${a}`],
      ["GET", `/scan/items/${item}`],
    ];
    for (const [method, route, body] of routes) {
      const refused = [s.guest, stranger.user];
      if (method !== "GET") refused.push(s.viewer);
      for (const as of refused) {
        const response = await s.request(as, method, route, body);
        // A workspace route a guest can't use reads as missing.
        const status = as === s.guest ? 404 : 403;
        expect([response.status, method, route]).toEqual([
          status,
          method,
          route,
        ]);
      }
    }
    // Through their own workspace, another one's records don't exist.
    const theirs = stranger.workspace.id;
    await db.insert(workspaceAppTable).values({
      workspaceId: theirs,
      appKey: "inventory",
      enabled: true,
      enabledBy: stranger.user.id,
    });
    for (const [method, route, body] of [
      ["GET", path],
      ["GET", `${path}/lines`],
      ["GET", `${path}/export`],
      ["GET", `/scan/bins/${a}`],
      ["GET", `/scan/items/${item}`],
      ["POST", `${path}/entries`, entry],
      ["POST", `${path}/post`, {}],
      ["POST", `${path}/cancel`],
      ["DELETE", path],
    ] as [string, string, Json?][]) {
      const response = await s.request(
        stranger.user,
        method,
        route,
        body,
        theirs,
      );
      expect([response.status, method, route]).toEqual([404, method, route]);
    }
    const foreign = await s.request(
      stranger.user,
      "GET",
      "/scan?code=P-1",
      undefined,
      theirs,
    );
    expect(await foreign.json()).toEqual({
      exact: false,
      bins: [],
      items: [],
      lots: [],
    });

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, s.workspaceId));
    for (const [method, route, body] of routes) {
      const response = await s.request(s.owner, method, route, body);
      expect([response.status, method, route]).toEqual([403, method, route]);
    }
  });

  it("lets a member plan and count, and only stock:adjust post", async () => {
    const s = await scene();
    const item = await s.item("P-1");
    const a = await s.bin("A");
    await s.post([{ itemId: item, binId: a, quantity: "4" }]);
    const count = await s.ok(s.member, "POST", "/counts", {
      siteId: s.siteId,
    });
    const path = `/counts/${count.id}`;
    await s.ok(s.member, "POST", `${path}/start`);
    await s.ok(s.counter, "POST", `${path}/entries`, {
      itemId: item,
      binId: a,
      quantity: "3",
    });
    await s.ok(s.member, "POST", `${path}/confirm`, {});
    const refused = await s.request(s.member, "POST", `${path}/post`, {});
    expect(refused.status).toBe(403);
    // A member without stock:adjust changes nothing, the API key or
    // a retry alike.
    expect(await s.onHand(item, a)).toBe("4");
    expect((await s.request(s.member, "POST", `${path}/post`, {})).status).toBe(
      403,
    );
    await s.ok(s.owner, "POST", `${path}/post`, {});
    expect(await s.onHand(item, a)).toBe("3");
  });
});

describe("the floor Scan page", () => {
  it("names bins and items by code, number or label link, and what is near", async () => {
    const s = await scene();
    const item = await s.item("P-100");
    const a = await s.bin("A-01");
    await s.post([{ itemId: item, binId: a, quantity: "6" }]);
    const scan = (code: string) =>
      s.ok(s.member, "GET", `/scan?code=${encodeURIComponent(code)}`);
    expect(await scan("a-01")).toMatchObject({
      exact: true,
      bins: [{ id: a, code: "A-01", active: true }],
      items: [],
    });
    expect(await scan(" p-100 ")).toMatchObject({
      exact: true,
      items: [{ id: item, unit: "EA", stocked: true }],
    });
    const origin = new URL(
      process.env.MARGAYA_CLIENT_URL || "http://localhost:5173",
    ).origin;
    const link = (path: string) =>
      scan(`${origin}/dashboard/workspace/${s.workspaceId}/${path}`);
    expect((await link(`inventory/locations/${a}`)).bins[0].id).toBe(a);
    expect((await link(`assets/${a}`)).bins[0].id).toBe(a);
    expect((await link(`items/item/${item}`)).items[0].id).toBe(item);
    expect((await link(`items/item/${item}?tab=stock`)).items[0].id).toBe(item);
    expect(await scan("100")).toMatchObject({
      exact: false,
      items: [{ id: item }],
    });
    expect(await s.ok(s.member, "GET", `/scan/bins/${a}`)).toMatchObject({
      stock: [{ item: { id: item }, onHand: "6" }],
      more: false,
    });
    expect(await s.ok(s.member, "GET", `/scan/items/${item}`)).toMatchObject({
      places: [{ bin: { id: a }, onHand: "6" }],
    });
    // Without stock:read: what is there, but not how much.
    expect(await s.ok(s.counter, "GET", `/scan/bins/${a}`)).toMatchObject({
      stock: [{ item: { id: item }, onHand: null }],
    });
  });

  it("opens a location's stock page from the scanner anywhere in the app", async () => {
    const s = await scene();
    const a = await s.bin("A-01");
    const response = await s.raw(
      s.member,
      "GET",
      `/workspace/${s.workspaceId}/scan/a-01`,
    );
    expect(response.status).toBe(200);
    // One code, one page: the register's entry of the same place is left out.
    expect(((await response.json()) as Json).matches).toEqual([
      expect.objectContaining({
        recordId: a,
        path: `inventory/locations/${a}`,
      }),
    ]);
  });
});
