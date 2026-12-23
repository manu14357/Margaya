import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  inspectionChecklistTable,
  inventoryBalanceTable,
  inventoryDocumentTable,
  inventoryItemSettingsTable,
  inventoryKanbanTable,
  inventoryLedgerTable,
  inventoryLocationTable,
  itemCategoryTable,
  itemTable,
  registerItemTable,
  siteTable,
  taskItemTable,
  taskTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { carryPlanning } from "../../apps/api/src/inventory-stock/item-settings";
import { runStockLevelCheck } from "../../apps/api/src/inventory-stock/jobs";
import { checkLevels } from "../../apps/api/src/inventory-stock/kanban-refill";
import {
  checkAllMinimums,
  checkMinimums,
} from "../../apps/api/src/inventory-stock/reorder";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Stock levels, bins, minimums, the opening import, kanban cards and the
// guard on an item's unit and tracking, through the real routes.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

beforeEach(async () => {
  await resetTestDatabase();
});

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
    text,
  };
}

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const member = await addWorkspaceMember(workspaceId, "member");
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const guest = await addWorkspaceMember(workspaceId, "guest");
  for (const appKey of ["items", ...(appOn ? ["inventory"] : [])]) {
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
        decimals: 2,
      })
      .returning();
    return row?.id ?? "";
  };
  const each = await unit("EA");
  const other = await unit("BAG");
  const item = async (
    number: string,
    options: Partial<typeof itemTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: `Part ${number}`,
        unitId: each,
        tracking: "quantity",
        ...options,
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
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const call = (as: User, method: string, path: string, body?: unknown) =>
    request(as, method, `/inventory/${workspaceId}${path}`, body);
  const get = async (path: string, as: User = owner) =>
    ok(await call(as, "GET", path));
  const bin = async (code: string, options: Json = {}) => {
    const created = await ok(
      await call(owner, "POST", "/locations", {
        siteId: main,
        code,
        name: `Place ${code}`,
        ...options,
      }),
    );
    return created.id as string;
  };
  const document = async (body: Json) => {
    const draft = await ok(
      await call(owner, "POST", "/documents", { siteId: main, ...body }),
    );
    return ok(await call(owner, "POST", `/documents/${draft.id}/post`, {}));
  };
  const receive = (itemId: string, binId: string | null, quantity: string) =>
    document({
      kind: "receipt",
      lines: [{ itemId, quantity, toBinId: binId }],
    });
  const ship = (itemId: string, binId: string | null, quantity: string) =>
    document({
      kind: "shipment",
      lines: [{ itemId, quantity, fromBinId: binId }],
    });
  return {
    owner,
    member,
    viewer,
    guest,
    workspaceId,
    each,
    other,
    main,
    site,
    item,
    bin,
    request,
    call,
    get,
    receive,
    ship,
  };
}

const linkedTasks = (itemId: string) =>
  db
    .select({ id: taskTable.id, title: taskTable.title })
    .from(taskItemTable)
    .innerJoin(taskTable, eq(taskTable.id, taskItemTable.taskId))
    .where(eq(taskItemTable.itemId, itemId));

async function closeTask(taskId: string) {
  const [task] = await db
    .select()
    .from(taskTable)
    .where(eq(taskTable.id, taskId));
  const [done] = await db
    .select()
    .from(schema.columnTable)
    .where(
      and(
        eq(schema.columnTable.projectId, task?.projectId ?? ""),
        eq(schema.columnTable.isFinal, true),
      ),
    );
  expect(done).toBeDefined();
  await db
    .update(taskTable)
    .set({
      status: done?.slug ?? "done",
      columnId: done?.id ?? null,
      completedAt: new Date(),
    })
    .where(eq(taskTable.id, taskId));
}

describe("who may do what", () => {
  it("keeps stock to its readers and its workspace", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    for (const path of [
      "/stock",
      `/stock/items/${itemId}`,
      "/stock/movements",
      "/stock/movements.csv",
      "/locations",
      "/kanban",
    ]) {
      expect((await s.call(s.viewer, "GET", path)).status, path).toBe(200);
      // A guest sees no module at all.
      expect([403, 404], path).toContain(
        (await s.call(s.guest, "GET", path)).status,
      );
    }
    const writes = [
      ["PATCH", `/stock/items/${itemId}/sites/${s.main}`, { minQuantity: "1" }],
      ["POST", "/stock/opening-import", { csv: "item,quantity\nP-1,1" }],
      ["POST", "/locations", { siteId: s.main, code: "X", name: "X" }],
      [
        "POST",
        "/kanban",
        { itemId, siteId: s.main, quantity: "1", action: "task" },
      ],
    ] as const;
    for (const [method, path, body] of writes) {
      for (const person of [s.viewer, s.member]) {
        const answer = await s.call(person, method, path, body);
        expect(answer.status, path).toBe(403);
      }
    }

    const stranger = await createWorkspaceMember({ role: "owner" });
    expect((await s.call(stranger.user, "GET", "/stock")).status).toBe(403);
    const foreign = await scene();
    const theirs = await foreign.item("P-9");
    expect(
      (await s.call(s.owner, "GET", `/stock/items/${theirs}`)).status,
    ).toBe(404);
    const wrongSite = await s.call(
      s.owner,
      "PATCH",
      `/stock/items/${itemId}/sites/${foreign.main}`,
      { minQuantity: "1" },
    );
    expect(wrongSite.status).toBe(404);
  });

  it("answers 403 while the app is off", async () => {
    const s = await scene({ appOn: false });
    for (const path of ["/stock", "/stock/movements", "/locations", "/kanban"])
      expect((await s.call(s.owner, "GET", path)).status, path).toBe(403);
  });
});

describe("stock list and movements", () => {
  it("pages items and narrows by view, site and text", async () => {
    const s = await scene();
    const shelf = await s.bin("SHELF");
    const hold = await s.bin("HOLD", { nettable: false });
    const a1 = await s.item("A-1");
    const a2 = await s.item("A-2");
    await s.item("B-1");
    await s.item("SERVICE", { tracking: "none" });
    await s.receive(a1, shelf, "10");
    await s.receive(a1, hold, "4.5");
    await s.receive(a2, shelf, "2");

    const first = await s.get("/stock?limit=2");
    expect(first.items.map((row: Json) => row.number)).toEqual(["A-1", "A-2"]);
    expect(first.items[0]).toMatchObject({
      onHand: "14.5",
      available: "10",
      siteCount: 1,
      negative: false,
    });
    const second = await s.get(
      `/stock?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`,
    );
    expect(second.items.map((row: Json) => row.number)).toEqual(["B-1"]);
    expect(second.nextCursor).toBeNull();

    expect((await s.get("/stock?view=in_stock")).items).toHaveLength(2);
    expect((await s.get("/stock?q=a-2")).items).toHaveLength(1);
    const elsewhere = await s.site("SECOND");
    const there = await s.get(`/stock?view=in_stock&siteId=${elsewhere}`);
    expect(there.items).toHaveLength(0);

    const one = await s.get(`/stock/items/${a1}`);
    expect(one).toMatchObject({ onHand: "14.5", available: "10" });
    expect(one.sites[0].bins).toHaveLength(2);
  });

  it("lists movements newest first with filters, and exports the same", async () => {
    const s = await scene();
    const area = await s.bin("AREA");
    const shelf = await s.bin("SHELF", { parentId: area });
    const a = await s.item("A-1");
    const b = await s.item("B-1");
    await s.receive(a, shelf, "10");
    await s.receive(b, null, "3");
    await s.ship(a, shelf, "4");

    const all = await s.get("/stock/movements?limit=2");
    expect(all.movements.map((row: Json) => row.quantity)).toEqual(["-4", "3"]);
    expect(all.movements[0].document.number).toBeTruthy();
    const rest = await s.get(
      `/stock/movements?limit=2&cursor=${encodeURIComponent(all.nextCursor)}`,
    );
    expect(rest.movements).toHaveLength(1);
    const count = async (query: string) =>
      (await s.get(`/stock/movements?${query}`)).movements.length;
    // A place holds what is inside it.
    expect(await count(`binId=${area}`)).toBe(2);
    expect(await count("kind=shipment")).toBe(1);
    expect(await count("from=2000-01-01&to=2000-12-31")).toBe(0);

    const csv = await s.call(
      s.owner,
      "GET",
      `/stock/movements.csv?itemId=${a}`,
    );
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("x-margaya-truncated")).toBe("false");
    const lines = (await csv.text()).trim().split(/\r?\n/);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"-4"');
  });

  it("exports the listed stock by item and site, as the list is filtered", async () => {
    const s = await scene();
    const [category] = await db
      .insert(itemCategoryTable)
      .values({ workspaceId: s.workspaceId, name: "Fasteners" })
      .returning();
    const bolt = await s.item("BOLT", {
      revision: "B",
      name: "=Bolt",
      categoryId: category?.id,
    });
    const nut = await s.item("NUT");
    await s.item("PIN");
    await s.item("IDEA", { tracking: "none" });
    const west = await s.site("WEST");
    const held = await s.bin("HELD");
    await db
      .update(inventoryLocationTable)
      .set({ nettable: false })
      .where(eq(inventoryLocationTable.registerItemId, held));
    await s.receive(bolt, null, "10.5");
    await s.receive(bolt, held, "2");
    await s.receive(nut, null, "3");
    await db.insert(inventoryItemSettingsTable).values([
      {
        workspaceId: s.workspaceId,
        itemId: bolt,
        siteId: west,
        minQuantity: "5",
        belowMinimumSince: new Date(),
      },
      {
        workspaceId: s.workspaceId,
        itemId: nut,
        siteId: s.main,
        minQuantity: "1",
      },
    ]);
    const path = (query: string) =>
      `/workspace/${s.workspaceId}/records/inventory_stock/export${query}`;
    const rows = async (query: string) => {
      const response = await s.request(s.viewer, "GET", path(query));
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text.toLowerCase()).not.toContain("cost");
      const [head, ...lines] = text
        .replace(/^\uFEFF/, "")
        .trim()
        .split(/\r?\n/);
      expect(head?.replaceAll('"', "")).toBe(
        "item,revision,name,category,site_code,site,on_hand,available,unit,minimum",
      );
      return lines.map((line) => line.replaceAll('"', ""));
    };
    const boltMain = "BOLT,B,'=Bolt,Fasteners,MAIN,MAIN,12.5,10.5,EA,";
    const boltWest = "BOLT,B,'=Bolt,Fasteners,WEST,WEST,0,0,EA,5";
    const nutMain = "NUT,,Part NUT,,MAIN,MAIN,3,3,EA,1";
    expect(await rows("?view=in_stock")).toEqual([boltMain, nutMain]);
    expect(await rows("?view=below")).toEqual([boltWest]);
    expect(await rows("?view=negative")).toEqual([]);
    expect(await rows("?view=all")).toEqual([
      boltMain,
      boltWest,
      nutMain,
      "PIN,,Part PIN,,,,0,0,EA,",
    ]);
    expect(await rows("")).toHaveLength(4);
    expect(await rows("?view=all&q=nut")).toEqual([nutMain]);
    expect(await rows(`?view=all&categoryId=${category?.id}`)).toEqual([
      boltMain,
      boltWest,
    ]);
    // One site: every listed item, with what is there.
    expect(await rows(`?view=all&siteId=${west}`)).toEqual([
      boltWest,
      "NUT,,Part NUT,,WEST,WEST,0,0,EA,",
      "PIN,,Part PIN,,WEST,WEST,0,0,EA,",
    ]);

    // Readers of stock only, and only this list: it is no record type that
    // search, scans or the file library could show.
    expect([403, 404]).toContain(
      (await s.request(s.guest, "GET", path(""))).status,
    );
    const history = `/workspace/${s.workspaceId}/records/inventory_stock/${bolt}/history`;
    expect((await s.request(s.owner, "GET", history)).status).toBe(404);
    const library = await s.request(
      s.owner,
      "GET",
      `/workspace/${s.workspaceId}/files`,
    );
    expect(await library.text()).not.toContain("inventory_stock");
  });
});

describe("bins", () => {
  it("keep their place while they hold stock or history", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const used = await s.bin("USED");
    const empty = await s.bin("EMPTY");
    const parent = await s.bin("PARENT");
    await s.bin("CHILD", { parentId: parent });
    const remove = async (id: string) =>
      (await s.call(s.owner, "DELETE", `/locations/${id}`)).status;
    await s.receive(itemId, used, "5");

    expect(await remove(used)).toBe(409);
    expect((await s.get(`/locations/${used}`)).deleteBlockedBy).toBe("stock");
    await s.ship(itemId, used, "5");
    expect(await remove(used)).toBe(409);
    expect((await s.get(`/locations/${used}`)).deleteBlockedBy).toBe("history");
    expect(await remove(parent)).toBe(409);
    expect(await remove(empty)).toBe(200);

    // The asset register may not take it away either.
    const viaRegister = await s.request(
      s.owner,
      "DELETE",
      `/asset-register/${used}`,
    );
    expect(viaRegister.status).toBe(409);
    const [still] = await db
      .select()
      .from(inventoryLocationTable)
      .where(eq(inventoryLocationTable.registerItemId, used));
    expect(still).toBeDefined();

    // Turned off, it stays readable and takes no new stock.
    await ok(
      await s.call(s.owner, "PATCH", `/locations/${used}`, { active: false }),
    );
    expect((await s.get(`/locations/${used}`)).active).toBe(false);
    const draft = await s.call(s.owner, "POST", "/documents", {
      kind: "receipt",
      siteId: s.main,
      lines: [{ itemId, quantity: "1", toBinId: used }],
    });
    let status = draft.status;
    if (draft.ok) {
      const { id } = (await draft.json()) as Json;
      status = (await s.call(s.owner, "POST", `/documents/${id}/post`, {}))
        .status;
    }
    expect(status).toBeGreaterThanOrEqual(400);
  });

  it("take register locations over without a second record", async () => {
    const s = await scene();
    const [location] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: s.workspaceId,
        kind: "location",
        name: "Old rack",
        code: "RACK-7",
      })
      .returning();
    const offered = await s.get("/locations/adoptable");
    expect(offered.locations.map((row: Json) => row.code)).toEqual(["RACK-7"]);
    const added = await ok(
      await s.call(s.owner, "POST", "/locations/adopt", {
        siteId: s.main,
        registerItemIds: [location?.id],
      }),
    );
    expect(added).toEqual({ added: 1 });
    expect((await s.get("/locations")).locations).toHaveLength(1);
    expect((await s.get("/locations/adoptable")).locations).toHaveLength(0);
  });
});

describe("minimums", () => {
  async function planned() {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    await s.receive(itemId, shelf, "10");
    const settings = `/stock/items/${itemId}/sites/${s.main}`;
    await ok(
      await s.call(s.owner, "PATCH", settings, {
        minQuantity: "5",
        maxQuantity: "20",
        reorderProjectId: project.id,
      }),
    );
    const check = () =>
      checkMinimums({ workspaceId: s.workspaceId, itemIds: [itemId] });
    return { ...s, project, itemId, shelf, settings, check };
  }

  it("open one task when stock falls below, and none at the minimum", async () => {
    const s = await planned();
    await s.ship(s.itemId, s.shelf, "5");
    await s.check();
    expect(await linkedTasks(s.itemId)).toHaveLength(0);

    // The posting itself asks, through its event.
    await s.ship(s.itemId, s.shelf, "2");
    await vi.waitFor(
      async () => expect(await linkedTasks(s.itemId)).toHaveLength(1),
      { timeout: 10_000 },
    );
    const [task] = await linkedTasks(s.itemId);
    expect(task?.title).toBe("Reorder P-1: 17 EA");
    const stock = await s.get(`/stock/items/${s.itemId}`);
    expect(stock.sites[0].settings.reorderTask.id).toBe(task?.id);
    expect((await s.get("/stock?view=below")).items).toHaveLength(1);

    // More movements, the nightly run and many checks at once: still one.
    await s.ship(s.itemId, s.shelf, "1");
    await Promise.all(Array.from({ length: 6 }, s.check));
    await checkAllMinimums();
    await runStockLevelCheck();
    expect(await linkedTasks(s.itemId)).toHaveLength(1);
  });

  it("open exactly one task when many checks see the shortage first", async () => {
    const s = await planned();
    await db
      .update(inventoryItemSettingsTable)
      .set({ minQuantity: "50", maxQuantity: null })
      .where(eq(inventoryItemSettingsTable.itemId, s.itemId));
    await Promise.all(Array.from({ length: 8 }, s.check));
    expect(await linkedTasks(s.itemId)).toHaveLength(1);
  });

  it("wait the lead time after a closed task, and start over after recovery", async () => {
    const s = await planned();
    await s.ship(s.itemId, s.shelf, "8");
    await s.check();
    const [first] = await linkedTasks(s.itemId);
    await closeTask(first?.id ?? "");
    await s.check();
    expect(await linkedTasks(s.itemId)).toHaveLength(1);
    // The goods never came: after the lead time it asks again.
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    await db
      .update(taskTable)
      .set({ completedAt: daysAgo(30) })
      .where(eq(taskTable.id, first?.id ?? ""));
    await db
      .update(inventoryItemSettingsTable)
      .set({ belowMinimumSince: daysAgo(40) })
      .where(eq(inventoryItemSettingsTable.itemId, s.itemId));
    await s.check();
    expect(await linkedTasks(s.itemId)).toHaveLength(2);

    // Back above the minimum, then short once more: a new shortage.
    await s.receive(s.itemId, s.shelf, "20");
    await s.check();
    expect((await s.get("/stock?view=below")).items).toHaveLength(0);
    for (const task of await linkedTasks(s.itemId)) await closeTask(task.id);
    await s.ship(s.itemId, s.shelf, "21");
    await s.check();
    expect(await linkedTasks(s.itemId)).toHaveLength(3);
  });

  it("keep the task under way when a new revision takes over", async () => {
    const s = await planned();
    await s.ship(s.itemId, s.shelf, "8");
    await s.check();
    expect(await linkedTasks(s.itemId)).toHaveLength(1);
    await db
      .update(itemTable)
      .set({ isCurrentRevision: false })
      .where(eq(itemTable.id, s.itemId));
    const next = await s.item("P-1", { revision: "B" });
    await carryPlanning(s.workspaceId, next);
    // Nothing of the new revision is in stock, and the task is still open.
    await checkMinimums({ workspaceId: s.workspaceId, itemIds: [next] });
    expect(await linkedTasks(next)).toHaveLength(0);
    const [task] = await linkedTasks(s.itemId);
    const stock = await s.get(`/stock/items/${next}`);
    expect(stock.sites[0].settings).toMatchObject({
      minQuantity: "5",
      reorderTask: { id: task?.id },
    });
  });

  it("name no checklist of a hidden project, and no numbers without stock:read", async () => {
    const s = await planned();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
      slug: "secret",
    });
    const [checklist] = await db
      .insert(inspectionChecklistTable)
      .values({
        workspaceId: s.workspaceId,
        projectId: project.id,
        name: "Hidden checklist",
      })
      .returning();
    await ok(
      await s.call(
        s.owner,
        "PATCH",
        `/stock/items/${s.itemId}/sites/${s.main}`,
        { inspectOnReceipt: true, inspectionChecklistId: checklist?.id },
      ),
    );
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, project.id));
    const seen = await s.get(`/stock/items/${s.itemId}`, s.member);
    expect(seen.sites[0].settings).toMatchObject({
      inspectionChecklist: null,
      hiddenInspectionChecklist: true,
    });
    expect(JSON.stringify(seen)).not.toContain("Hidden checklist");

    // A role that reads items but no stock gets the entry without numbers.
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "drafter",
      permission: JSON.stringify({ item: ["read"], workspace: ["read"] }),
      createdAt: new Date(),
    });
    const drafter = await addWorkspaceMember(s.workspaceId, "drafter");
    const history = async (as: User) =>
      (
        await ok(
          await s.request(
            as,
            "GET",
            `/workspace/${s.workspaceId}/records/item/${s.itemId}/history`,
          ),
        )
      ).events.filter(
        (event: Json) => event.action === "stock_settings_changed",
      );
    const own = await history(s.member);
    expect(own.length).toBeGreaterThan(0);
    expect(own[0].changes).not.toEqual({});
    const read = await history(drafter);
    expect(read).toHaveLength(own.length);
    for (const event of read) expect(event.changes).toEqual({});
  });

  it("refuse numbers that make no sense and places of another site", async () => {
    const s = await planned();
    const patch = (body: Json) => s.call(s.owner, "PATCH", s.settings, body);
    for (const body of [
      { minQuantity: "30" },
      { minQuantity: "-1" },
      { minQuantity: "abc" },
      { leadTimeDays: -1 },
    ]) {
      expect((await patch(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await patch({ reorderProjectId: "nope" })).status).toBe(404);
    const second = await s.site("SECOND");
    const far = await s.bin("FAR", { siteId: second });
    expect((await patch({ defaultBinId: far })).status).toBe(400);
    const cleared = await ok(
      await patch({ minQuantity: null, maxQuantity: null }),
    );
    expect(cleared.sites[0].settings.minQuantity).toBeNull();
    const untracked = await s.item("SRV", { tracking: "none" });
    const notStocked = await s.call(
      s.owner,
      "PATCH",
      `/stock/items/${untracked}/sites/${s.main}`,
      { minQuantity: "1" },
    );
    expect(notStocked.status).toBe(400);
  });
});

describe("opening stock import", () => {
  const counts = async () => {
    const [ledger] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(inventoryLedgerTable);
    const [documents] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(inventoryDocumentTable);
    const [balances] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(inventoryBalanceTable);
    return [ledger?.count, documents?.count, balances?.count];
  };

  it("writes nothing on a dry run, posts once and refuses the same rows again", async () => {
    const s = await scene();
    await s.item("P-1");
    await s.item("P-2");
    await s.bin("SHELF");
    const second = await s.site("SECOND");
    const csv = [
      "item,site,location,quantity,unit,note",
      "P-1,MAIN,SHELF,10,EA,from the old list",
      "P-2,MAIN,,2.5,,",
      "P-2,SECOND,,7,,",
    ].join("\n");
    const send = (body: Json) =>
      s.call(s.owner, "POST", "/stock/opening-import", { csv, ...body });

    const dry = await ok(await send({ dryRun: true }));
    expect(dry).toMatchObject({ dryRun: true, committed: false, create: 3 });
    expect(dry.problems).toEqual([]);
    expect(await counts()).toEqual([0, 0, 0]);

    // Two people at once: one import.
    const both = await Promise.all([send({}), send({})]);
    const reports = await Promise.all(
      both.map((answer) => answer.json() as Promise<Json>),
    );
    expect(
      reports.filter((report) => report.committed === true),
      JSON.stringify(reports),
    ).toHaveLength(1);
    expect(await counts()).toEqual([3, 2, 3]);
    expect((await s.get("/stock")).items).toMatchObject([
      { number: "P-1", onHand: "10" },
      { number: "P-2", onHand: "9.5" },
    ]);
    const there = await s.get(`/stock?siteId=${second}&view=in_stock`);
    expect(there.items).toHaveLength(1);

    // The same rows in another order, checked or sent, are the same file.
    const [head, ...rows] = csv.split("\n");
    const shuffled = [head, ...rows.reverse()].join("\n");
    for (const body of [{ dryRun: true }, {}]) {
      const again = await ok(await send({ ...body, csv: shuffled }));
      expect(again.committed).toBe(false);
      expect(again.problems[0]?.message).toMatch(/already/i);
    }
    expect(await counts()).toEqual([3, 2, 3]);
  });

  it("names every bad row and writes none of them", async () => {
    const s = await scene();
    await s.item("P-1");
    await s.item("SRV", { tracking: "none" });
    const csv = [
      "item,site,location,quantity,unit",
      "P-1,MAIN,,5,",
      "NOPE,MAIN,,1,",
      "SRV,MAIN,,1,",
      "P-1,NOWHERE,,1,",
      "P-1,MAIN,MISSING,1,",
      "P-1,MAIN,,-3,",
      "P-1,MAIN,,5,BAG",
    ].join("\n");
    const report = await ok(
      await s.call(s.owner, "POST", "/stock/opening-import", { csv }),
    );
    expect(report.committed).toBe(false);
    expect(report.problems.map((problem: Json) => problem.row)).toEqual(
      expect.arrayContaining([3, 4, 5, 6, 7, 8]),
    );
    expect(await counts()).toEqual([0, 0, 0]);
  });

  it("asks before adding to items that have stock already", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    await s.receive(itemId, null, "1");
    const csv = "item,site,quantity\nP-1,MAIN,5";
    const send = (body: Json = {}) =>
      s.call(s.owner, "POST", "/stock/opening-import", { csv, ...body });
    const dry = await ok(await send({ dryRun: true }));
    expect(dry.warnings.map((entry: Json) => entry.code)).toEqual([
      "opening_stock_exists",
    ]);
    expect(await refused(await send())).toMatchObject({
      status: 409,
      codes: ["opening_stock_exists"],
    });
    const acknowledged = { acknowledgedWarnings: ["opening_stock_exists"] };
    const done = await ok(await send(acknowledged));
    expect(done.committed).toBe(true);
    // Voiding the receipt makes room for the same file again.
    await ok(
      await s.call(s.owner, "POST", `/documents/${done.documents[0].id}/void`, {
        reason: "Wrong list",
      }),
    );
    expect((await ok(await send(acknowledged))).committed).toBe(true);
  });
});

describe("kanban cards", () => {
  async function cards() {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const itemId = await s.item("P-1");
    const line = await s.bin("LINE");
    const store = await s.bin("STORE");
    await s.receive(itemId, store, "100");
    const send = (body: Json) =>
      s.call(s.owner, "POST", "/kanban", {
        itemId,
        siteId: s.main,
        binId: line,
        quantity: "10",
        ...body,
      });
    const create = async (body: Json) => ok(await send(body));
    return { ...s, project, itemId, line, store, send, create };
  }

  it("ask for one task per card however often they are scanned", async () => {
    const s = await cards();
    const card = await s.create({ action: "task", projectId: s.project.id });
    const scan = (as: User = s.member) =>
      s.call(as, "POST", `/kanban/${card.id}/scan`, {});
    expect((await scan(s.viewer)).status).toBe(403);
    const answers = await Promise.all([scan(), scan(), scan()]);
    for (const answer of answers) expect(answer.status).toBe(200);
    expect(await linkedTasks(s.itemId)).toHaveLength(1);
    const [task] = await linkedTasks(s.itemId);
    expect(task?.title).toBe("Refill P-1: 10 EA");
    expect((await s.get("/kanban?view=open")).cards).toHaveLength(1);
    await closeTask(task?.id ?? "");
    await ok(await scan());
    expect(await linkedTasks(s.itemId)).toHaveLength(2);
  });

  it("prepare a transfer draft that moves nothing until it is posted", async () => {
    const s = await cards();
    const card = await s.create({ action: "transfer", fromBinId: s.store });
    await ok(await s.call(s.member, "POST", `/kanban/${card.id}/scan`, {}));
    const open = await s.get(`/kanban/${card.id}`);
    expect(open.openRefill).toMatchObject({ type: "transfer", state: "open" });
    const held = await db
      .select()
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.binId, s.line));
    expect(held).toHaveLength(0);
    await ok(
      await s.call(
        s.owner,
        "POST",
        `/documents/${open.openRefill.id}/post`,
        {},
      ),
    );
    expect((await s.get(`/kanban/${card.id}`)).openRefill).toBeNull();
    expect((await s.get(`/locations/${s.line}/stock`)).stock).toMatchObject([
      { onHand: "10" },
    ]);
  });

  it("ask by themselves below their level, once", async () => {
    const s = await cards();
    await s.create({
      action: "transfer",
      fromBinId: s.store,
      levelQuantity: "25",
    });
    await Promise.all(
      Array.from({ length: 4 }, () =>
        checkLevels({ workspaceId: s.workspaceId, itemIds: [s.itemId] }),
      ),
    );
    const transfers = await db
      .select()
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.kind, "transfer"));
    expect(transfers).toHaveLength(1);
    expect(transfers[0]?.status).toBe("draft");
  });

  it("wait after a closed task until goods came in, then ask again", async () => {
    const s = await cards();
    await s.create({
      action: "task",
      projectId: s.project.id,
      levelQuantity: "25",
    });
    const check = () =>
      checkLevels({ workspaceId: s.workspaceId, itemIds: [s.itemId] });
    await check();
    const [first] = await linkedTasks(s.itemId);
    await closeTask(first?.id ?? "");
    // Closed with nothing put there: the goods are on their way.
    await check();
    expect(await linkedTasks(s.itemId)).toHaveLength(1);
    await s.receive(s.itemId, s.line, "30");
    await s.ship(s.itemId, s.line, "20");
    await check();
    expect(await linkedTasks(s.itemId)).toHaveLength(2);
  });

  it("open no task in a project that is in the trash", async () => {
    const s = await cards();
    const card = await s.create({ action: "task", projectId: s.project.id });
    await db
      .update(schema.projectTable)
      .set({ deletedAt: new Date() })
      .where(eq(schema.projectTable.id, s.project.id));
    expect(
      (await s.call(s.member, "POST", `/kanban/${card.id}/scan`, {})).status,
    ).toBe(409);
    expect(await linkedTasks(s.itemId)).toHaveLength(0);
  });

  it("refuse what can't work, and answer nothing while off", async () => {
    const s = await cards();
    for (const body of [
      { action: "task" },
      { action: "transfer" },
      { action: "transfer", fromBinId: s.line },
      { action: "task", projectId: s.project.id, quantity: "0" },
    ]) {
      const answer = await s.send(body);
      expect(answer.status, JSON.stringify(body)).toBe(400);
    }
    const card = await s.create({ action: "task", projectId: s.project.id });
    const path = `/kanban/${card.id}`;
    await ok(await s.call(s.owner, "PATCH", path, { active: false }));
    expect((await s.call(s.owner, "POST", `${path}/scan`, {})).status).toBe(
      409,
    );
    await ok(await s.call(s.owner, "DELETE", path));
    expect((await s.call(s.owner, "GET", path)).status).toBe(404);
    expect(await db.select().from(inventoryKanbanTable)).toHaveLength(0);
  });
});

describe("an item's unit and tracking", () => {
  it("stay once stock moved: single edit, bulk update and CSV", async () => {
    const s = await scene();
    const moved = await s.item("MOVED");
    const fresh = await s.item("FRESH");
    const drafted = await s.item("DRAFTED");
    await s.receive(moved, null, "3");
    await s.ship(moved, null, "3");
    await ok(
      await s.call(s.owner, "POST", "/documents", {
        kind: "receipt",
        siteId: s.main,
        lines: [{ itemId: drafted, quantity: "1" }],
      }),
    );
    const edit = (id: string, body: Json) =>
      s.request(s.owner, "PATCH", `/items/item/${id}`, body);
    for (const body of [{ unitId: s.other }, { tracking: "none" }]) {
      expect(await refused(await edit(moved, body))).toMatchObject({
        status: 422,
        codes: ["item_has_movements"],
      });
    }
    expect(
      await refused(await edit(drafted, { tracking: "none" })),
    ).toMatchObject({ status: 422, codes: ["item_in_open_stock_work"] });
    await ok(await edit(moved, { name: "Renamed" }));

    for (const row of [
      "MOVED,Part,part,BAG,quantity",
      "MOVED,Part,part,EA,none",
    ]) {
      const report = await ok(
        await s.request(
          s.owner,
          "POST",
          `/items/workspace/${s.workspaceId}/import`,
          {
            csv: `number,name,kind,unit,tracking\nFRESH,Part,part,BAG,quantity\n${row}`,
          },
        ),
      );
      expect(report.committed).toBe(false);
      expect(report.problems).toMatchObject([{ row: 3 }]);
    }
    const bulk = await s.request(
      s.owner,
      "POST",
      `/items/workspace/${s.workspaceId}/bulk-update`,
      { itemIds: [moved], tracking: "none" },
    );
    expect(await refused(bulk)).toMatchObject({
      status: 422,
      codes: ["item_has_movements"],
    });
    const [row] = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, moved));
    expect(row).toMatchObject({ unitId: s.each, tracking: "quantity" });

    // Without movements it changes, after the question about its numbers.
    await ok(
      await s.call(s.owner, "PATCH", `/stock/items/${fresh}/sites/${s.main}`, {
        minQuantity: "1",
      }),
    );
    expect(await refused(await edit(fresh, { unitId: s.other }))).toMatchObject(
      { status: 409, codes: ["item_planned_in_unit"] },
    );
    await ok(
      await edit(fresh, {
        unitId: s.other,
        acknowledgedWarnings: ["item_planned_in_unit"],
      }),
    );
  });
});
