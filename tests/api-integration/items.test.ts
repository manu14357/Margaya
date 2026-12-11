import { and, eq, sql } from "drizzle-orm";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  itemMethodLineTable,
  itemMethodTable,
  itemSupersessionTable,
  itemTable,
  numberSequenceTable,
  taskItemTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { createApiKey } from "./helpers/api-keys";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The Items app (wave 2, Lane G) end to end: the app gate, the role matrix
// and hidden 404s, numbering (sequence and typed), the unique number per
// kind and revision, categories and their defaults, update and delete
// guards, revisions (copy with the method, release, obsolete), bulk update,
// CSV import and export, task links and their guard, supersession, the
// settings, events carrying ids only, and the read-only MCP tools.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

const ITEM_EVENTS = [
  "item.created",
  "item.updated",
  "item.deleted",
  "item.revision_created",
  "item.status_changed",
  "item.imported",
  "item.categories_changed",
  "item.settings_changed",
  "item.task_items_changed",
];

const published: { type: string; data: Json }[] = [];

beforeAll(async () => {
  for (const type of ITEM_EVENTS) {
    await subscribeToEvent<Json>(type, async (data) => {
      published.push({ type, data });
    });
  }
});

beforeEach(async () => {
  await resetTestDatabase();
  published.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const guest = await addWorkspaceMember(workspace.id, "guest");
  if (appOn) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "items",
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const [each, kilogram] = await db
    .insert(unitTable)
    .values([
      {
        workspaceId: workspace.id,
        code: "ea",
        name: "Each",
        dimension: "count",
        standardCode: "ea",
      },
      {
        workspaceId: workspace.id,
        code: "kg",
        name: "Kilogram",
        dimension: "mass",
        decimals: 3,
      },
    ])
    .returning();
  if (!each || !kilogram) throw new Error("no units");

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
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const call = (as: User, method: string, path: string, body?: unknown) =>
    request(as, method, `/items${path}`, body);
  const ok = async <T = Json>(
    response: Response | Promise<Response>,
  ): Promise<T> => {
    const res = await response;
    if (res.status !== 200) {
      throw new Error(`${res.status}: ${await res.text()}`);
    }
    return (await res.json()) as T;
  };
  const ws = `/workspace/${workspace.id}`;
  const create = (body: Json = {}, as: User = owner) =>
    ok(call(as, "POST", ws, { kind: "part", name: "Bracket", ...body }));
  const task = async (title = "Build the frame") => {
    const { project, columns } = await createProjectFixture({
      workspaceId: workspace.id,
    });
    const [row] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title,
        status: "to-do",
        columnId: columns.todo.id,
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();
    if (!row) throw new Error("no task");
    return { task: row, project };
  };
  const setTaskItems = (
    taskId: string,
    items: Json[],
    acknowledgedWarnings?: string[],
    as: User = owner,
  ) => call(as, "PUT", `/task/${taskId}`, { items, acknowledgedWarnings });
  return {
    owner: owner as User,
    admin: admin as User,
    member: member as User,
    viewer: viewer as User,
    guest: guest as User,
    workspace,
    units: { each, kilogram },
    request,
    call,
    ok,
    ws,
    create,
    task,
    setTaskItems,
  };
}

async function itemRow(id: string) {
  const [row] = await db.select().from(itemTable).where(eq(itemTable.id, id));
  return row;
}

/**
 * A bare change request row. Plain SQL with only the columns this file
 * needs, so the fixture does not depend on every column of the table.
 */
async function openChange(workspaceId: string, taskId: string, stage: string) {
  const id = `cr-${crypto.randomUUID()}`;
  await db.execute(
    sql`insert into "change_request" ("id", "workspace_id", "task_id", "number", "stage") values (${id}, ${workspaceId}, ${taskId}, 'CR-00001', ${stage})`,
  );
  return { id };
}

async function familyOf(workspaceId: string, number: string) {
  return db
    .select()
    .from(itemTable)
    .where(
      and(eq(itemTable.workspaceId, workspaceId), eq(itemTable.number, number)),
    );
}

describe("app gate and roles", () => {
  it("answers 403 APP_DISABLED while the Items app is off", async () => {
    const s = await scene({ appOn: false });
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId: s.workspace.id,
        number: "IT-00001",
        kind: "part",
        name: "Hidden",
        unitId: s.units.each.id,
      })
      .returning();
    if (!row) throw new Error("no item");
    for (const [method, path, body] of [
      ["GET", s.ws, undefined],
      ["POST", s.ws, { kind: "part", name: "Nope" }],
      ["GET", `/item/${row.id}`, undefined],
      ["GET", `${s.ws}/settings`, undefined],
    ] as const) {
      const res = await s.call(s.owner, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json()).toMatchObject({ code: "APP_DISABLED" });
    }
    expect(await familyOf(s.workspace.id, "IT-00001")).toHaveLength(1);
  });

  it("gives a person with two roles what either role grants, and a guest nothing more", async () => {
    const s = await scene();
    const roleOf = (user: User, role: string) =>
      db
        .update(schema.workspaceUserTable)
        .set({ role })
        .where(
          and(
            eq(schema.workspaceUserTable.workspaceId, s.workspace.id),
            eq(schema.workspaceUserTable.userId, user.id),
          ),
        );
    const item = await s.create({ name: "Bolt" });
    const remove = () => s.call(s.member, "DELETE", `/item/${item.id}`);
    expect((await remove()).status).toBe(403);
    // A guest role among them keeps the person a guest.
    await roleOf(s.guest, "guest,admin");
    expect((await s.call(s.guest, "GET", s.ws)).status).toBe(404);
    await roleOf(s.member, "viewer,admin");
    expect((await s.call(s.member, "GET", s.ws)).status).toBe(200);
    expect((await remove()).status).toBe(200);
  });

  it("lets a viewer read, a member create and update, an admin delete, and a guest nothing", async () => {
    const s = await scene();
    const item = await s.create({ name: "Bolt" }, s.member);
    expect(item.number).toBe("IT-00001");

    // Viewer: read only.
    expect((await s.call(s.viewer, "GET", s.ws)).status).toBe(200);
    expect((await s.call(s.viewer, "GET", `/item/${item.id}`)).status).toBe(
      200,
    );
    expect(
      (await s.call(s.viewer, "POST", s.ws, { kind: "part", name: "x" }))
        .status,
    ).toBe(403);
    expect(
      (await s.call(s.viewer, "PATCH", `/item/${item.id}`, { name: "x" }))
        .status,
    ).toBe(403);

    // Member: create and update, never delete.
    const renamed = await s.ok(
      s.call(s.member, "PATCH", `/item/${item.id}`, { name: "Hex bolt" }),
    );
    expect(renamed.name).toBe("Hex bolt");
    expect((await s.call(s.member, "DELETE", `/item/${item.id}`)).status).toBe(
      403,
    );

    // Guest: workspace routes refuse, item routes hide the row.
    const guestList = await s.call(s.guest, "GET", s.ws);
    expect([403, 404]).toContain(guestList.status);
    expect((await s.call(s.guest, "GET", `/item/${item.id}`)).status).toBe(404);
    expect(
      (await s.call(s.guest, "POST", s.ws, { kind: "part", name: "x" })).status,
    ).not.toBe(200);

    // Admin: delete.
    expect(
      await s.ok(s.call(s.admin, "DELETE", `/item/${item.id}`)),
    ).toMatchObject({ id: item.id, deleted: true });
    expect(await itemRow(item.id)).toBeUndefined();
  });

  it("hides another workspace's item behind 404", async () => {
    const s = await scene();
    const item = await s.create();
    const other = await scene();
    for (const [method, path, body] of [
      ["GET", `/item/${item.id}`, undefined],
      ["PATCH", `/item/${item.id}`, { name: "Taken over" }],
      ["DELETE", `/item/${item.id}`, undefined],
      ["GET", `/item/${item.id}/revisions`, undefined],
      ["POST", `/item/${item.id}/revisions`, {}],
      ["POST", `/item/${item.id}/release`, {}],
      ["GET", `/item/${item.id}/supersession`, undefined],
    ] as const) {
      const res = await other.call(other.owner, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    // Their own workspace's list never shows it, nor the bulk update.
    const list = await other.ok(other.call(other.owner, "GET", other.ws));
    expect(list.items).toEqual([]);
    const bulk = await other.call(
      other.owner,
      "POST",
      `${other.ws}/bulk-update`,
      {
        itemIds: [item.id],
        active: false,
      },
    );
    expect(bulk.status).toBe(400);
    expect((await itemRow(item.id))?.name).toBe("Bracket");
    expect((await itemRow(item.id))?.active).toBe(true);
  });
});

describe("a new workspace", () => {
  it("creates its first item although nobody has read its units yet", async () => {
    const s = await scene();
    await db.delete(unitTable).where(eq(unitTable.workspaceId, s.workspace.id));
    const first = await s.create({ name: "First" });
    expect(first).toMatchObject({ unit: { code: "EA" } });
  });
});

describe("numbering", () => {
  it("takes numbers from the item sequence, and refuses a taken number per kind and revision", async () => {
    const s = await scene();
    const first = await s.create({ name: "First" });
    const second = await s.create({ name: "Second" });
    expect(first).toMatchObject({
      number: "IT-00001",
      revision: "",
      revisionStatus: "draft",
      isCurrentRevision: true,
      unit: { id: s.units.each.id, code: "ea" },
      supply: "buy",
      tracking: "none",
    });
    expect(second.number).toBe("IT-00002");
    const [sequence] = await db
      .select()
      .from(numberSequenceTable)
      .where(
        and(
          eq(numberSequenceTable.workspaceId, s.workspace.id),
          eq(numberSequenceTable.key, "item"),
        ),
      );
    expect(sequence?.next).toBe(3);

    // Same number and kind (any case, any revision): 409.
    for (const body of [
      { number: "IT-00001" },
      { number: "it-00001" },
      { number: "IT-00001", revision: "B" },
    ]) {
      const res = await s.call(s.owner, "POST", s.ws, {
        kind: "part",
        name: "Clash",
        ...body,
      });
      expect(res.status, JSON.stringify(body)).toBe(409);
    }
    // Another kind may share the number.
    const consumable = await s.create({
      number: "IT-00001",
      kind: "consumable",
      name: "Same number, other kind",
    });
    expect(consumable.number).toBe("IT-00001");
    expect(await familyOf(s.workspace.id, "IT-00001")).toHaveLength(2);

    // A typed number moves the counter past it.
    await s.create({ number: "IT-00050", name: "Typed" });
    const next = await s.create({ name: "After typed" });
    expect(next.number).toBe("IT-00051");
  });

  it("skips automatic numbers a typed one already holds", async () => {
    const s = await scene();
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId: s.workspace.id,
        number: "it-00001",
        kind: "material",
        name: "Came from elsewhere",
        unitId: s.units.each.id,
        supply: "buy",
      })
      .returning();
    expect(row).toBeTruthy();
    expect((await s.create({ name: "Next" })).number).toBe("IT-00002");
  });

  it("needs a typed number in manual mode, and item_settings:manage to switch it", async () => {
    const s = await scene();
    expect(
      await s.ok(s.call(s.viewer, "GET", `${s.ws}/settings`)),
    ).toMatchObject({ releaseControl: "warn", numberMode: "auto" });
    for (const as of [s.member, s.viewer]) {
      const denied = await s.call(as, "PATCH", `${s.ws}/settings`, {
        numberMode: "manual",
      });
      expect(denied.status).toBe(403);
    }
    const settings = await s.ok(
      s.call(s.admin, "PATCH", `${s.ws}/settings`, {
        numberMode: "manual",
        releaseControl: "enforce",
      }),
    );
    expect(settings).toMatchObject({
      numberMode: "manual",
      releaseControl: "enforce",
    });
    const settingsEvent = published.find(
      (event) => event.type === "item.settings_changed",
    );
    expect(settingsEvent?.data.changed.sort()).toEqual([
      "numberMode",
      "releaseControl",
    ]);

    const missing = await s.call(s.member, "POST", s.ws, {
      kind: "part",
      name: "No number",
    });
    expect(missing.status).toBe(400);
    const typed = await s.create({ number: "BRK-1", name: "Typed" }, s.member);
    expect(typed.number).toBe("BRK-1");
  });
});

describe("categories", () => {
  it("adds, renames, archives and deletes categories, needing item_settings:manage", async () => {
    const s = await scene();
    const body = {
      name: "Sheet metal",
      defaultKind: "material",
      defaultSupply: "make",
      defaultTracking: "quantity",
      defaultUnitId: s.units.kilogram.id,
    };
    expect(
      (await s.call(s.member, "POST", `${s.ws}/categories`, body)).status,
    ).toBe(403);
    const category = await s.ok(
      s.call(s.admin, "POST", `${s.ws}/categories`, body),
    );
    expect(category).toMatchObject({ ...body, archived: false, itemCount: 0 });
    const clash = await s.call(s.owner, "POST", `${s.ws}/categories`, {
      name: "sheet metal",
    });
    expect(clash.status).toBe(409);
    const foreignUnit = await scene();
    expect(
      (
        await s.call(s.owner, "POST", `${s.ws}/categories`, {
          name: "Elsewhere",
          defaultUnitId: foreignUnit.units.each.id,
        })
      ).status,
    ).toBe(400);

    // Defaults fill what a new item leaves out; typed values win.
    const filled = await s.create({ name: "Panel", categoryId: category.id });
    expect(filled).toMatchObject({
      supply: "make",
      tracking: "quantity",
      unit: { id: s.units.kilogram.id },
      category: { id: category.id, name: "Sheet metal" },
    });
    const typed = await s.create({
      name: "Bought panel",
      categoryId: category.id,
      supply: "buy",
      tracking: "none",
      unitId: s.units.each.id,
    });
    expect(typed).toMatchObject({
      supply: "buy",
      tracking: "none",
      unit: { id: s.units.each.id },
    });
    const viewerList = await s.ok(
      s.call(s.viewer, "GET", `${s.ws}/categories`),
    );
    expect(viewerList.categories).toHaveLength(1);
    expect(viewerList.categories[0].itemCount).toBe(2);

    expect(
      (
        await s.call(s.member, "PATCH", `/category/${category.id}`, {
          name: "x",
        })
      ).status,
    ).toBe(403);
    const archived = await s.ok(
      s.call(s.owner, "PATCH", `/category/${category.id}`, {
        name: "Sheet",
        archived: true,
      }),
    );
    expect(archived).toMatchObject({ name: "Sheet", archived: true });
    expect(
      (await s.ok(s.call(s.owner, "GET", `${s.ws}/categories`))).categories,
    ).toEqual([]);
    expect(
      (
        await s.ok(
          s.call(s.owner, "GET", `${s.ws}/categories?includeArchived=true`),
        )
      ).categories,
    ).toHaveLength(1);

    // Another workspace can't reach it.
    expect(
      (
        await foreignUnit.call(
          foreignUnit.owner,
          "DELETE",
          `/category/${category.id}`,
        )
      ).status,
    ).toBe(404);

    expect(
      (await s.call(s.member, "DELETE", `/category/${category.id}`)).status,
    ).toBe(403);
    await s.ok(s.call(s.owner, "DELETE", `/category/${category.id}`));
    // Items keep everything but the category.
    const after = await itemRow(filled.id);
    expect(after).toMatchObject({ categoryId: null, supply: "make" });
    expect(
      published.filter((event) => event.type === "item.categories_changed")
        .length,
    ).toBeGreaterThanOrEqual(3);
  });
});

describe("update and delete", () => {
  it("applies release control to engineering fields of a released revision", async () => {
    const s = await scene();
    const item = await s.create({ name: "Shaft" });
    await s.ok(s.call(s.owner, "POST", `/item/${item.id}/release`, {}));

    // warn (the default): 409 until acknowledged; descriptive fields pass.
    const warned = await s.call(s.member, "PATCH", `/item/${item.id}`, {
      supply: "make",
    });
    expect(warned.status).toBe(409);
    const answer = await warned.json();
    expect(answer.code).toBe("PREFLIGHT_WARNINGS");
    expect(answer.problems.map((p: Json) => p.code)).toEqual(["item_released"]);
    expect((await itemRow(item.id))?.supply).toBe("buy");
    const acknowledged = await s.ok(
      s.call(s.member, "PATCH", `/item/${item.id}`, {
        supply: "make",
        acknowledgedWarnings: ["item_released"],
      }),
    );
    expect(acknowledged.supply).toBe("make");
    expect(
      (
        await s.call(s.member, "PATCH", `/item/${item.id}`, {
          description: "Hardened",
        })
      ).status,
    ).toBe(200);

    // enforce: 422, never acknowledged.
    await s.ok(
      s.call(s.owner, "PATCH", `${s.ws}/settings`, {
        releaseControl: "enforce",
      }),
    );
    const blocked = await s.call(s.member, "PATCH", `/item/${item.id}`, {
      supply: "buy",
      acknowledgedWarnings: ["item_released"],
    });
    expect(blocked.status).toBe(422);
    expect((await blocked.json()).code).toBe("PREFLIGHT_BLOCKED");
    expect((await itemRow(item.id))?.supply).toBe("make");
    const detail = await s.ok(s.call(s.viewer, "GET", `/item/${item.id}`));
    expect(detail.engineeringLocked).toBe(true);

    // Tracking: batch and serial need Lots; a service is never tracked.
    const draft = await s.create({ name: "Draft" });
    expect(
      (
        await s.call(s.owner, "PATCH", `/item/${draft.id}`, {
          tracking: "batch",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await s.call(s.owner, "POST", s.ws, {
          kind: "service",
          name: "Calibration",
          tracking: "quantity",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await s.call(s.owner, "PATCH", `/item/${draft.id}`, {
          externalUrl: "javascript:alert(1)",
        })
      ).status,
    ).toBe(400);
  });

  it("refuses to delete a released revision or an item a BOM or task uses", async () => {
    const s = await scene();
    const parent = await s.create({ name: "Frame", supply: "make" });
    const component = await s.create({ name: "Tube" });
    const [method] = await db
      .insert(itemMethodTable)
      .values({
        workspaceId: s.workspace.id,
        itemId: parent.id,
        version: 1,
        status: "draft",
      })
      .returning();
    if (!method) throw new Error("no method");
    await db.insert(itemMethodLineTable).values({
      workspaceId: s.workspace.id,
      methodId: method.id,
      parentItemId: parent.id,
      componentItemId: component.id,
      quantity: "2",
      unitId: s.units.each.id,
      position: 1,
      lineType: "bought",
    });

    const inBom = await s.call(s.owner, "DELETE", `/item/${component.id}`);
    expect(inBom.status).toBe(409);
    expect(await itemRow(component.id)).toBeDefined();

    const linked = await s.create({ name: "Linked" });
    const { task } = await s.task();
    await s.ok(s.setTaskItems(task.id, [{ itemId: linked.id }]));
    expect((await s.call(s.owner, "DELETE", `/item/${linked.id}`)).status).toBe(
      409,
    );
    await s.ok(s.setTaskItems(task.id, []));

    const released = await s.create({ name: "Released" });
    await s.ok(s.call(s.owner, "POST", `/item/${released.id}/release`, {}));
    expect(
      (await s.call(s.owner, "DELETE", `/item/${released.id}`)).status,
    ).toBe(409);

    // Unlinked, it goes.
    published.length = 0;
    await s.ok(s.call(s.owner, "DELETE", `/item/${linked.id}`));
    expect(await itemRow(linked.id)).toBeUndefined();
    const deleted = published.find((event) => event.type === "item.deleted");
    expect(deleted?.data).toMatchObject({
      workspaceId: s.workspace.id,
      itemId: linked.id,
    });
  });

  it("updates several items in one transaction, all or nothing", async () => {
    const s = await scene();
    const a = await s.create({ name: "A" });
    const b = await s.create({ name: "B" });
    const category = await s.ok(
      s.call(s.owner, "POST", `${s.ws}/categories`, { name: "Fasteners" }),
    );
    expect(
      (
        await s.call(s.viewer, "POST", `${s.ws}/bulk-update`, {
          itemIds: [a.id],
          active: false,
        })
      ).status,
    ).toBe(403);
    const result = await s.ok(
      s.call(s.member, "POST", `${s.ws}/bulk-update`, {
        itemIds: [a.id, b.id, a.id],
        categoryId: category.id,
        supply: "stock",
      }),
    );
    expect(result).toEqual({ updated: 2 });
    for (const id of [a.id, b.id]) {
      expect(await itemRow(id)).toMatchObject({
        categoryId: category.id,
        supply: "stock",
      });
    }
    const bulkEvents = published.filter(
      (event) => event.type === "item.updated" && event.data.bulk,
    );
    expect(bulkEvents.map((event) => event.data.itemId).sort()).toEqual(
      [a.id, b.id].sort(),
    );

    // One refusal (batch tracking) and nothing is written.
    const refused = await s.call(s.member, "POST", `${s.ws}/bulk-update`, {
      itemIds: [a.id, b.id],
      tracking: "serial",
    });
    expect(refused.status).toBe(400);
    expect((await itemRow(a.id))?.tracking).toBe("none");

    // A released item in the batch warns for both under warn.
    await s.ok(s.call(s.owner, "POST", `/item/${b.id}/release`, {}));
    const warned = await s.call(s.member, "POST", `${s.ws}/bulk-update`, {
      itemIds: [a.id, b.id],
      supply: "make",
    });
    expect(warned.status).toBe(409);
    expect((await itemRow(a.id))?.supply).toBe("stock");
    await s.ok(
      s.call(s.member, "POST", `${s.ws}/bulk-update`, {
        itemIds: [a.id, b.id],
        supply: "make",
        acknowledgedWarnings: ["item_released"],
      }),
    );
    expect((await itemRow(a.id))?.supply).toBe("make");
    expect((await itemRow(b.id))?.supply).toBe("make");
  });
});

describe("revisions", () => {
  it("copies a revision with its method, moves the current flag on release, and obsoletes", async () => {
    const s = await scene();
    const item = await s.create({ name: "Bracket", supply: "make" });
    const bolt = await s.create({ name: "Bolt" });
    const [method] = await db
      .insert(itemMethodTable)
      .values({
        workspaceId: s.workspace.id,
        itemId: item.id,
        version: 1,
        status: "active",
      })
      .returning();
    if (!method) throw new Error("no method");
    await db.insert(itemMethodLineTable).values({
      workspaceId: s.workspace.id,
      methodId: method.id,
      parentItemId: item.id,
      componentItemId: bolt.id,
      quantity: "4",
      unitId: s.units.each.id,
      position: 1,
      lineType: "bought",
    });
    await s.ok(s.call(s.owner, "POST", `/item/${item.id}/release`, {}));

    // A member may draft a revision; a viewer may not.
    expect(
      (await s.call(s.viewer, "POST", `/item/${item.id}/revisions`, {})).status,
    ).toBe(403);
    const created = await s.ok(
      s.call(s.member, "POST", `/item/${item.id}/revisions`, {}),
    );
    const revA = created.item;
    expect(revA).toMatchObject({
      number: item.number,
      revision: "A",
      revisionStatus: "draft",
      isCurrentRevision: false,
    });
    expect(created.methodId).toBeTruthy();
    const [copied] = await db
      .select()
      .from(itemMethodTable)
      .where(eq(itemMethodTable.id, created.methodId));
    expect(copied).toMatchObject({ itemId: revA.id, status: "draft" });
    const copiedLines = await db
      .select()
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, created.methodId));
    expect(copiedLines).toHaveLength(1);
    expect(copiedLines[0]).toMatchObject({
      componentItemId: bolt.id,
      parentItemId: revA.id,
    });
    // The source's active method is untouched.
    expect(
      (
        await db
          .select()
          .from(itemMethodTable)
          .where(eq(itemMethodTable.id, method.id))
      )[0]?.status,
    ).toBe("active");

    // A taken label is refused and nothing more is written.
    const taken = await s.call(s.member, "POST", `/item/${item.id}/revisions`, {
      revision: "a",
    });
    expect(taken.status).toBe(409);
    expect(await familyOf(s.workspace.id, item.number)).toHaveLength(2);
    expect(
      await db
        .select()
        .from(itemMethodTable)
        .where(eq(itemMethodTable.itemId, revA.id)),
    ).toHaveLength(1);

    const list = await s.ok(
      s.call(s.viewer, "GET", `/item/${item.id}/revisions`),
    );
    expect(list.revisions.map((r: Json) => r.revision).sort()).toEqual([
      "",
      "A",
    ]);

    // Release: item_method:release only; a made item without an active
    // method warns first; then the flag moves.
    expect(
      (await s.call(s.member, "POST", `/item/${revA.id}/release`, {})).status,
    ).toBe(403);
    const warned = await s.call(
      s.admin,
      "POST",
      `/item/${revA.id}/release`,
      {},
    );
    expect(warned.status).toBe(409);
    expect((await warned.json()).problems[0].code).toBe("no_active_method");
    const released = await s.ok(
      s.call(s.admin, "POST", `/item/${revA.id}/release`, {
        acknowledgedWarnings: ["no_active_method"],
      }),
    );
    expect(released).toMatchObject({
      revisionStatus: "released",
      isCurrentRevision: true,
      active: true,
    });
    expect((await itemRow(item.id))?.isCurrentRevision).toBe(false);
    const current = await s.ok(s.call(s.owner, "GET", s.ws));
    expect(
      current.items
        .filter((i: Json) => i.number === item.number)
        .map((i: Json) => i.id),
    ).toEqual([revA.id]);
    const again = await s.call(s.admin, "POST", `/item/${revA.id}/release`, {
      acknowledgedWarnings: ["no_active_method"],
    });
    expect(again.status).toBe(409);

    // Obsolete: released only, once.
    expect(
      (await s.call(s.member, "POST", `/item/${item.id}/obsolete`)).status,
    ).toBe(403);
    const obsolete = await s.ok(
      s.call(s.admin, "POST", `/item/${item.id}/obsolete`),
    );
    expect(obsolete.revisionStatus).toBe("obsolete");
    expect(
      (await s.call(s.admin, "POST", `/item/${item.id}/obsolete`)).status,
    ).toBe(409);
    const statusEvents = published.filter(
      (event) => event.type === "item.status_changed",
    );
    expect(statusEvents.at(-1)?.data).toMatchObject({
      itemId: item.id,
      from: "released",
      to: "obsolete",
    });
    const revisionEvent = published.find(
      (event) => event.type === "item.revision_created",
    );
    expect(revisionEvent?.data).toMatchObject({
      itemId: revA.id,
      fromItemId: item.id,
    });
  });

  it("retires the working draft when the next revision is released before it", async () => {
    const s = await scene();
    const item = await s.create({ name: "Never released" });
    const { item: revA } = await s.ok(
      s.call(s.owner, "POST", `/item/${item.id}/revisions`, {}),
    );
    await s.ok(s.call(s.owner, "POST", `/item/${revA.id}/release`, {}));
    expect(await itemRow(item.id)).toMatchObject({
      revisionStatus: "obsolete",
      isCurrentRevision: false,
    });
    expect(await itemRow(revA.id)).toMatchObject({
      revisionStatus: "released",
      isCurrentRevision: true,
    });
  });

  it("leaves a change request's draft revision to that change", async () => {
    const s = await scene();
    const item = await s.create({ name: "Owned" });
    const { task } = await s.task("Change the part");
    const change = await openChange(s.workspace.id, task.id, "draft");
    await db
      .update(itemTable)
      .set({ createdByChangeId: change.id, active: false })
      .where(eq(itemTable.id, item.id));
    const detail = await s.ok(s.call(s.owner, "GET", `/item/${item.id}`));
    expect(detail.allowedActions).not.toContain("release");
    expect(
      (await s.call(s.owner, "POST", `/item/${item.id}/release`, {})).status,
    ).toBe(409);
    expect(
      (await s.call(s.owner, "PATCH", `/item/${item.id}`, { active: true }))
        .status,
    ).toBe(409);
    expect((await itemRow(item.id))?.active).toBe(false);
  });
});

describe("CSV import and export", () => {
  it("checks the whole file in a dry run, writes nothing on a problem, and commits", async () => {
    const s = await scene();
    const existing = await s.create({ name: "Old name", number: "P-1" });
    await s.ok(
      s.call(s.owner, "POST", `${s.ws}/categories`, { name: "Fasteners" }),
    );
    const before = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.workspaceId, s.workspace.id));

    const good = [
      "number,revision,kind,name,unit,supply,category,active",
      "P-1,,part,New name,ea,buy,Fasteners,true",
      "P-2,,part,Washer,ea,buy,,true",
      ",,material,Steel,kg,buy,Fasteners,true",
    ].join("\n");
    const dry = await s.ok(
      s.call(s.member, "POST", `${s.ws}/import`, { csv: good, dryRun: true }),
    );
    expect(dry).toMatchObject({
      dryRun: true,
      committed: false,
      total: 3,
      create: 2,
      update: 1,
      created: 0,
      updated: 0,
      problems: [],
    });
    expect(
      await db
        .select()
        .from(itemTable)
        .where(eq(itemTable.workspaceId, s.workspace.id)),
    ).toHaveLength(before.length);

    const bad = [
      "number,revision,kind,name,unit,tracking,category",
      "P-3,,part,Nut,ea,none,",
      "P-4,,gizmo,Thing,ea,none,",
      "P-5,,part,Plate,lbs,serial,Nowhere",
      "P-1,B,part,Unknown revision,ea,none,",
      "P-3,,part,Repeat,ea,none,",
    ].join("\n");
    const refused = await s.ok(
      s.call(s.member, "POST", `${s.ws}/import`, { csv: bad }),
    );
    expect(refused.committed).toBe(false);
    const byRow = (row: number) =>
      refused.problems
        .filter((p: Json) => p.row === row)
        .map((p: Json) => p.column);
    expect(byRow(2)).toEqual([]);
    expect(byRow(3)).toContain("kind");
    expect(byRow(4)).toEqual(
      expect.arrayContaining(["unit", "tracking", "category"]),
    );
    expect(byRow(5)).toContain("revision");
    expect(byRow(6)).toEqual([null]);
    expect(await familyOf(s.workspace.id, "P-3")).toEqual([]);

    // A viewer can't import; the commit writes every row.
    expect(
      (await s.call(s.viewer, "POST", `${s.ws}/import`, { csv: good })).status,
    ).toBe(403);
    published.length = 0;
    const committed = await s.ok(
      s.call(s.member, "POST", `${s.ws}/import`, { csv: good }),
    );
    expect(committed).toMatchObject({
      committed: true,
      created: 2,
      updated: 1,
      problems: [],
    });
    expect((await itemRow(existing.id))?.name).toBe("New name");
    const [washer] = await familyOf(s.workspace.id, "P-2");
    expect(washer).toMatchObject({ name: "Washer", revisionStatus: "draft" });
    const steel = await db
      .select()
      .from(itemTable)
      .where(
        and(
          eq(itemTable.workspaceId, s.workspace.id),
          eq(itemTable.name, "Steel"),
        ),
      );
    expect(steel[0]).toMatchObject({
      kind: "material",
      unitId: s.units.kilogram.id,
    });
    expect(steel[0]?.number).toMatch(/^IT-\d{5}$/);
    const imported = published.find((event) => event.type === "item.imported");
    expect(imported?.data).toMatchObject({ created: 2, updated: 1 });

    // Running it again changes nothing.
    const repeat = await s.ok(
      s.call(s.member, "POST", `${s.ws}/import`, {
        csv: good.replace(
          ",,material,Steel",
          `${steel[0]?.number},,material,Steel`,
        ),
        dryRun: true,
      }),
    );
    expect(repeat).toMatchObject({ create: 0, update: 0, skip: 3 });
  });

  it("finds an item by its number when the file has no kind, and keeps the rules of an edit", async () => {
    const s = await scene();
    const steel = await s.create({
      kind: "material",
      name: "Steel",
      number: "M-1",
    });
    const run = (csv: string) =>
      s.ok(s.call(s.member, "POST", `${s.ws}/import`, { csv }));
    const renamed = await run("number,name\nM-1,Steel sheet");
    expect(renamed).toMatchObject({ committed: true, created: 0, updated: 1 });
    expect((await itemRow(steel.id))?.name).toBe("Steel sheet");

    // Two kinds share the number: the file has to say which.
    await s.create({ name: "Steel part", number: "M-1" });
    const ambiguous = await run("number,name\nM-1,Which one");
    expect(ambiguous.committed).toBe(false);
    expect(ambiguous.problems[0]).toMatchObject({ column: "kind" });

    // A part a change request made stays off until that change releases it.
    const { task } = await s.task("Change the part");
    const change = await openChange(s.workspace.id, task.id, "draft");
    await db
      .update(itemTable)
      .set({ createdByChangeId: change.id, active: false })
      .where(eq(itemTable.id, steel.id));
    const on = await run("number,kind,name,active\nM-1,material,Steel,true");
    expect(on.problems[0]).toMatchObject({ column: "active" });
    await db.execute(
      sql`update "change_request" set "stage" = 'in_review' where "id" = ${change.id}`,
    );
    const frozen = await run("number,kind,name\nM-1,material,Renamed");
    expect(frozen.committed).toBe(false);
    expect(frozen.problems[0].message).toContain("frozen");
  });

  it("exports the list through the record export route, by role and workspace", async () => {
    const s = await scene();
    await s.create({ name: "Exported, with a comma", number: "E-1" });
    const inactive = await s.create({ name: "Retired", number: "E-2" });
    await s.ok(
      s.call(s.owner, "PATCH", `/item/${inactive.id}`, { active: false }),
    );
    const other = await scene();
    await other.create({ name: "Elsewhere", number: "E-9" });

    const exportList = (as: User, query = "") =>
      s.request(
        as,
        "GET",
        `/workspace/${s.workspace.id}/records/item/export${query ? `?${query}` : ""}`,
      );
    const res = await exportList(s.viewer);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const text = (await res.text()).replace(/^﻿/, "");
    const lines = text.trim().split(/\r?\n/);
    // Every cell is quoted (the shared CSV writer).
    expect(lines[0]?.replaceAll('"', "")).toBe(
      "number,revision,kind,name,description,unit,supply,tracking,category,status,active,external_ref,external_url",
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"E-1"');
    expect(lines[1]).toContain('"Exported, with a comma"');
    expect(text).not.toContain("Elsewhere");
    expect(text).not.toContain("Retired");

    const all = await (await exportList(s.owner, "active=all")).text();
    expect(all).toContain("Retired");

    expect([403, 404]).toContain((await exportList(s.guest)).status);
    const stranger = await exportList(other.owner);
    expect([403, 404]).toContain(stranger.status);

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, s.workspace.id));
    const off = await exportList(s.owner);
    expect(off.status).toBe(403);
    expect((await off.json()).code).toBe("APP_DISABLED");
  });
});

describe("task items", () => {
  it("links items with quantity and role, and unlinks them", async () => {
    const s = await scene();
    const steel = await s.create({
      name: "Steel",
      kind: "material",
      unitId: s.units.kilogram.id,
    });
    const frame = await s.create({ name: "Frame", supply: "make" });
    const { task, project } = await s.task();

    expect(
      (
        await s.setTaskItems(
          task.id,
          [{ itemId: steel.id }],
          undefined,
          s.viewer,
        )
      ).status,
    ).toBe(403);
    // Draft current revisions link without a warning.
    const linked = await s.ok(
      s.setTaskItems(
        task.id,
        [
          { itemId: frame.id, quantity: "2", role: "output" },
          { itemId: steel.id, quantity: "1.25" },
        ],
        undefined,
        s.member,
      ),
    );
    expect(linked.items).toMatchObject([
      { item: { id: frame.id }, quantity: "2", role: "output" },
      {
        item: { id: steel.id },
        quantity: "1.25",
        role: "material",
        unit: { id: s.units.kilogram.id, code: "kg" },
      },
    ]);
    const read = await s.ok(s.call(s.viewer, "GET", `/task/${task.id}`));
    expect(read.items).toHaveLength(2);

    const changed = published.find(
      (event) => event.type === "item.task_items_changed",
    );
    expect(changed?.data).toMatchObject({
      workspaceId: s.workspace.id,
      projectId: project.id,
      taskId: task.id,
    });
    expect(changed?.data.added.sort()).toEqual([frame.id, steel.id].sort());

    // Sending the same links again (any spelling of the same quantity)
    // changes nothing and publishes nothing.
    published.length = 0;
    const same = await s.ok(
      s.setTaskItems(task.id, [
        { itemId: frame.id, quantity: "2.0", role: "output" },
        { itemId: steel.id, quantity: 1.25 },
      ]),
    );
    expect(same.items.map((entry: Json) => entry.quantity)).toEqual([
      "2",
      "1.25",
    ]);
    expect(
      published.filter((event) => event.type === "item.task_items_changed"),
    ).toEqual([]);

    const tasks = await s.ok(
      s.call(s.viewer, "GET", `/item/${steel.id}/tasks`),
    );
    expect(tasks.tasks).toHaveLength(1);
    expect(tasks.tasks[0]).toMatchObject({
      task: { id: task.id },
      project: { id: project.id },
    });

    // An each quantity has no decimals; a foreign item is refused.
    expect(
      (await s.setTaskItems(task.id, [{ itemId: frame.id, quantity: "1.5" }]))
        .status,
    ).toBe(400);
    const other = await scene();
    const foreign = await other.create({ name: "Foreign" });
    expect(
      (await s.setTaskItems(task.id, [{ itemId: foreign.id }])).status,
    ).toBe(400);
    expect(
      await db
        .select()
        .from(taskItemTable)
        .where(eq(taskItemTable.taskId, task.id)),
    ).toHaveLength(2);

    const cleared = await s.ok(s.setTaskItems(task.id, []));
    expect(cleared.items).toEqual([]);
    expect(
      await db
        .select()
        .from(taskItemTable)
        .where(eq(taskItemTable.taskId, task.id)),
    ).toHaveLength(0);
  });

  it("blocks inactive items and unreleased parts of an open change request, and warns for obsolete ones", async () => {
    const s = await scene();
    const { task } = await s.task();
    const { task: changeTask } = await s.task("The change");
    const change = await openChange(s.workspace.id, changeTask.id, "in_review");
    const fresh = await s.create({ name: "New part" });
    await db
      .update(itemTable)
      .set({ createdByChangeId: change.id, active: false })
      .where(eq(itemTable.id, fresh.id));

    const unreleased = await s.setTaskItems(
      task.id,
      [{ itemId: fresh.id }],
      ["item_unreleased_new"],
    );
    expect(unreleased.status).toBe(422);
    expect(await unreleased.json()).toMatchObject({
      code: "PREFLIGHT_BLOCKED",
      problems: [{ code: "item_unreleased_new", severity: "block" }],
    });

    const retired = await s.create({ name: "Retired" });
    await s.ok(
      s.call(s.owner, "PATCH", `/item/${retired.id}`, { active: false }),
    );
    const inactive = await s.setTaskItems(task.id, [{ itemId: retired.id }]);
    expect(inactive.status).toBe(422);
    expect((await inactive.json()).problems[0].code).toBe("item_inactive");

    const old = await s.create({ name: "Old" });
    await s.ok(s.call(s.owner, "POST", `/item/${old.id}/release`, {}));
    await s.ok(s.call(s.owner, "POST", `/item/${old.id}/obsolete`));
    const warned = await s.setTaskItems(task.id, [{ itemId: old.id }]);
    expect(warned.status).toBe(409);
    expect((await warned.json()).problems[0].code).toBe("item_obsolete");
    expect(
      await db
        .select()
        .from(taskItemTable)
        .where(eq(taskItemTable.taskId, task.id)),
    ).toHaveLength(0);
    await s.ok(
      s.setTaskItems(task.id, [{ itemId: old.id }], ["item_obsolete"]),
    );

    // A link already there stays when the item turns obsolete later; only
    // new links run the guard.
    const keep = await s.create({ name: "Kept" });
    await s.ok(s.call(s.owner, "POST", `/item/${keep.id}/release`, {}));
    await s.ok(
      s.setTaskItems(task.id, [{ itemId: old.id }, { itemId: keep.id }]),
    );
    await s.ok(s.call(s.owner, "POST", `/item/${keep.id}/obsolete`));
    await s.ok(
      s.setTaskItems(task.id, [
        { itemId: old.id },
        { itemId: keep.id, quantity: "3" },
      ]),
    );
  });
});

describe("supersession", () => {
  it("sets, reads, warns on new use, refuses loops, and clears", async () => {
    const s = await scene();
    const old = await s.create({ name: "Old bolt" });
    const successor = await s.create({ name: "New bolt" });
    const body = {
      mode: "prefer_new",
      successorItemId: successor.id,
      discontinuedOn: "2026-12-01",
      effectiveFrom: "2026-12-15",
      factor: "2",
    };

    expect(
      (await s.call(s.viewer, "PUT", `/item/${old.id}/supersession`, body))
        .status,
    ).toBe(403);
    // Every mode but consume_first needs a date; every mode but no_stock a
    // successor; never itself.
    for (const bad of [
      { ...body, discontinuedOn: null },
      { ...body, successorItemId: null },
      { ...body, successorItemId: old.id },
      { ...body, effectiveFrom: "2026-11-01" },
    ]) {
      const res = await s.call(
        s.member,
        "PUT",
        `/item/${old.id}/supersession`,
        bad,
      );
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    const set = await s.ok(
      s.call(s.member, "PUT", `/item/${old.id}/supersession`, body),
    );
    expect(set.supersession).toMatchObject({
      mode: "prefer_new",
      discontinuedOn: "2026-12-01",
      successor: { id: successor.id, number: successor.number },
    });
    const fromSuccessor = await s.ok(
      s.call(s.viewer, "GET", `/item/${successor.id}/supersession`),
    );
    expect(fromSuccessor.supersession).toBeNull();
    expect(fromSuccessor.supersedes.map((p: Json) => p.id)).toEqual([old.id]);
    expect(
      (await s.ok(s.call(s.viewer, "GET", `/item/${old.id}`))).superseded,
    ).toBe(true);

    // A loop back to the old number is refused.
    const loop = await s.call(
      s.member,
      "PUT",
      `/item/${successor.id}/supersession`,
      { ...body, successorItemId: old.id },
    );
    expect(loop.status).toBe(400);

    // The same number as another kind is another item: no loop.
    const tool = await s.create({
      kind: "tool",
      name: "Bolt driver",
      number: old.number,
    });
    await s.ok(
      s.call(s.member, "PUT", `/item/${successor.id}/supersession`, {
        ...body,
        successorItemId: tool.id,
      }),
    );
    await s.ok(
      s.call(s.member, "DELETE", `/item/${successor.id}/supersession`),
    );

    // New use warns.
    const { task } = await s.task();
    const warned = await s.setTaskItems(task.id, [{ itemId: old.id }]);
    expect(warned.status).toBe(409);
    expect((await warned.json()).problems[0].code).toBe("item_superseded");

    // Replacing keeps one row for the family.
    await s.ok(
      s.call(s.member, "PUT", `/item/${old.id}/supersession`, {
        mode: "no_stock",
        discontinuedOn: "2026-12-01",
      }),
    );
    expect(
      await db
        .select()
        .from(itemSupersessionTable)
        .where(eq(itemSupersessionTable.workspaceId, s.workspace.id)),
    ).toHaveLength(1);

    const cleared = await s.ok(
      s.call(s.member, "DELETE", `/item/${old.id}/supersession`),
    );
    expect(cleared.supersession).toBeNull();
    expect(
      (await s.call(s.member, "DELETE", `/item/${old.id}/supersession`)).status,
    ).toBe(404);
    await s.ok(s.setTaskItems(task.id, [{ itemId: old.id }]));
  });
});

describe("events", () => {
  it("carry ids, the number and field names only, never costs or values", async () => {
    const s = await scene();
    const item = await s.create({
      name: "Secret name",
      description: "Do not leak",
      properties: { price: "12.50" },
    });
    await s.ok(
      s.call(s.owner, "PATCH", `/item/${item.id}`, {
        name: "Another secret",
        properties: { cost: "99" },
      }),
    );
    const created = published.find((event) => event.type === "item.created");
    const updated = published.find((event) => event.type === "item.updated");
    const keys = (data: Json | undefined) =>
      Object.entries(data ?? {})
        // publishEvent adds the request's initiatorId to every event.
        .filter(([key, value]) => value !== undefined && key !== "initiatorId")
        .map(([key]) => key)
        .sort();
    expect(keys(created?.data)).toEqual(
      ["itemId", "kind", "number", "revision", "userId", "workspaceId"].sort(),
    );
    expect(keys(updated?.data)).toEqual(
      [
        "changed",
        "itemId",
        "number",
        "revision",
        "userId",
        "workspaceId",
      ].sort(),
    );
    expect(updated?.data.changed.sort()).toEqual(["name", "properties"]);
    for (const event of published) {
      const text = JSON.stringify(event.data);
      expect(text).not.toMatch(/secret|leak|12\.50|"99"/i);
      expect(Object.keys(event.data).join(",")).not.toMatch(/cost|price/i);
    }
  });
});

describe("MCP read tools", () => {
  it("search_items and get_item answer through the API with an API key", async () => {
    const s = await scene();
    const item = await s.create({ name: "Searchable flange" });
    await s.create({ name: "Something else" });
    vi.restoreAllMocks();
    const { app } = createApp();
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      app.request(new Request(input, init)),
    );
    const { key } = await createApiKey(s.viewer);
    const protocolVersion = "2026-07-28";
    const callTool = async (name: string, args: Json) => {
      const response = await app.request("/api/mcp", {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          "mcp-method": "tools/call",
          "mcp-name": name,
          "mcp-protocol-version": protocolVersion,
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name,
            arguments: args,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": protocolVersion,
              "io.modelcontextprotocol/clientInfo": {
                name: "it",
                version: "1",
              },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      });
      expect(response.status).toBe(200);
      const text = await response.text();
      const data = text
        .split("\n")
        .find((line) => line.startsWith("data: "))
        ?.slice(6);
      const body = JSON.parse(data ?? text) as {
        result: { content: Array<{ text: string }>; isError?: boolean };
      };
      return {
        text: body.result.content.map((part) => part.text).join("\n"),
        isError: body.result.isError === true,
      };
    };

    const search = await callTool("search_items", {
      workspaceId: s.workspace.id,
      q: "flange",
    });
    expect(search.isError, search.text).toBe(false);
    expect(search.text).toContain(item.id);
    expect(search.text).not.toContain("Something else");

    const got = await callTool("get_item", { id: item.id });
    expect(got.isError, got.text).toBe(false);
    expect(got.text).toContain("Searchable flange");

    const other = await scene();
    const foreign = await other.create({ name: "Foreign flange" });
    vi.restoreAllMocks();
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      app.request(new Request(input, init)),
    );
    const hidden = await callTool("get_item", { id: foreign.id });
    expect(hidden.isError).toBe(true);
    expect(hidden.text).not.toContain("Foreign flange");
  });
});
