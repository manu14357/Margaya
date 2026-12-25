import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  changeRequestTable,
  costRateTable,
  inspectionChecklistTable,
  itemCostTable,
  itemMethodLineTable,
  itemMethodTable,
  itemSettingsTable,
  itemTable,
  processTable,
  projectMemberTable,
  taskItemTable,
  unitTable,
  workCenterTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { activateMethod } from "../../apps/api/src/item-method/activate";
import { assertNoCycle } from "../../apps/api/src/item-method/cycle";
import { BOM_CSV_COLUMNS } from "../../apps/api/src/item-method/explode";
import { assertMethodWritable } from "../../apps/api/src/item-method/lock";
import { listWhereUsed } from "../../apps/api/src/item-method/where-used";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Make methods end to end: the app gate and roles, the BOM loop
// guard, the method lock (draft only, frozen change requests, release
// control), activation (one active version, repoint, repeat refusal,
// concurrent activations), copy, where-used visibility and the cost
// roll-up's cost:read gate. Events carry ids only.

type User = typeof schema.userTable.$inferSelect;

const published: { type: string; data: Record<string, unknown> }[] = [];

beforeAll(async () => {
  for (const type of ["item_method.updated", "item_method.activated"]) {
    await subscribeToEvent<Record<string, unknown>>(type, async (data) => {
      published.push({ type, data });
    });
  }
});

beforeEach(async () => {
  await resetTestDatabase();
  published.length = 0;
});

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  if (appOn) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "items",
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const [each, gram, kilogram] = await db
    .insert(unitTable)
    .values([
      {
        workspaceId: workspace.id,
        code: "ea",
        name: "Each",
        dimension: "count",
      },
      {
        workspaceId: workspace.id,
        code: "g",
        name: "Gram",
        dimension: "mass",
        decimals: 3,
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
  if (!each || !gram || !kilogram) throw new Error("no units");
  let counter = 0;
  const item = async (
    name: string,
    values: Partial<typeof itemTable.$inferInsert> = {},
  ) => {
    counter += 1;
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId: workspace.id,
        number: `IT-${String(counter).padStart(5, "0")}`,
        kind: "part",
        name,
        unitId: each.id,
        supply: "make",
        ...values,
      })
      .returning();
    if (!row) throw new Error("no item");
    return row;
  };

  const { app } = createApp();
  const call = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api/items${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  // biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
  const ok = async <T = Record<string, any>>(
    response: Response | Promise<Response>,
  ): Promise<T> => {
    const res = await response;
    if (res.status !== 200) {
      throw new Error(`${res.status}: ${await res.text()}`);
    }
    return (await res.json()) as T;
  };
  const draft = async (itemId: string, as: User = owner) =>
    (await ok(call(as, "POST", `/item/${itemId}/methods`, {}))).method
      .id as string;
  const addLine = (
    methodId: string,
    componentItemId: string,
    extra: Record<string, unknown> = {},
    as: User = owner,
  ) =>
    call(as, "POST", `/method/${methodId}/lines`, {
      componentItemId,
      quantity: "1",
      ...extra,
    });
  const activate = (methodId: string, as: User = owner, ack?: string[]) =>
    call(as, "POST", `/method/${methodId}/activate`, {
      acknowledgedWarnings: ack,
    });
  return {
    owner,
    member: member as User,
    viewer: viewer as User,
    workspace,
    units: { each, gram, kilogram },
    item,
    call,
    ok,
    draft,
    addLine,
    activate,
  };
}

async function methodsOf(itemId: string) {
  return db
    .select()
    .from(itemMethodTable)
    .where(eq(itemMethodTable.itemId, itemId));
}

describe("app gate and roles", () => {
  it("answers 403 while the Items app is off", async () => {
    const s = await scene({ appOn: false });
    const top = await s.item("Top");
    const res = await s.call(s.owner, "GET", `/item/${top.id}/methods`);
    expect(res.status).toBe(403);
  });

  it("lets a viewer read but not write, and a member write but not activate", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const part = await s.item("Bolt", { supply: "buy" });
    expect(
      (await s.call(s.viewer, "GET", `/item/${top.id}/methods`)).status,
    ).toBe(200);
    expect(
      (await s.call(s.viewer, "POST", `/item/${top.id}/methods`, {})).status,
    ).toBe(403);
    const methodId = await s.draft(top.id, s.member);
    expect((await s.addLine(methodId, part.id, {}, s.member)).status).toBe(200);
    expect((await s.addLine(methodId, part.id, {}, s.viewer)).status).toBe(403);
    expect((await s.activate(methodId, s.member)).status).toBe(403);
    expect((await s.activate(methodId, s.owner)).status).toBe(200);
  });

  it("hides another workspace's methods behind 404", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const methodId = await s.draft(top.id);
    const stranger = await createWorkspaceMember({ role: "owner" });
    const res = await s.call(stranger.user, "GET", `/method/${methodId}`);
    expect(res.status).toBe(404);
  });
});

describe("BOM lines", () => {
  it("refuses a loop through several levels, and a line using its own parent", async () => {
    const s = await scene();
    const a = await s.item("A");
    const b = await s.item("B");
    const c = await s.item("C");
    const mA = await s.draft(a.id);
    const mB = await s.draft(b.id);
    const mC = await s.draft(c.id);
    expect((await s.addLine(mA, b.id)).status).toBe(200);
    expect((await s.addLine(mB, c.id)).status).toBe(200);
    // C -> A closes A -> B -> C -> A, through drafts only.
    const loop = await s.addLine(mC, a.id);
    expect(loop.status).toBe(422);
    expect(await loop.json()).toMatchObject({ code: "BOM_LOOP" });
    const self = await s.addLine(mA, a.id);
    expect([422]).toContain(self.status);
    const rows = await db
      .select()
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, mC));
    expect(rows).toHaveLength(0);
  });

  it("needs a conversion factor for a unit other than the component's", async () => {
    const s = await scene();
    const top = await s.item("Bracket");
    const steel = await s.item("Steel sheet", {
      kind: "material",
      supply: "buy",
      unitId: s.units.kilogram.id,
    });
    const methodId = await s.draft(top.id);
    const missing = await s.addLine(methodId, steel.id, {
      quantity: "500",
      unitId: s.units.gram.id,
    });
    expect(missing.status).toBe(422);
    const detail = await s.ok(
      s.addLine(methodId, steel.id, {
        quantity: "500",
        unitId: s.units.gram.id,
        conversionFactor: "0.001",
        scrapPercent: "5",
      }),
    );
    expect(detail.lines[0]).toMatchObject({
      quantity: "500",
      conversionFactor: "0.001",
      scrapPercent: "5",
      lineType: "bought",
    });
    const bom = await s.ok(s.call(s.owner, "GET", `/item/${top.id}/bom`));
    expect(bom.nodes[0]).toMatchObject({
      quantityPer: "0.5",
      extendedWithScrap: "0.526316",
    });
  });

  it("reorders lines only with every id named once", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const x = await s.item("X", { supply: "buy" });
    const y = await s.item("Y", { supply: "buy" });
    const methodId = await s.draft(top.id);
    await s.ok(s.addLine(methodId, x.id));
    const detail = await s.ok(s.addLine(methodId, y.id));
    const ids = detail.lines.map((line: { id: string }) => line.id);
    const partial = await s.call(
      s.owner,
      "POST",
      `/method/${methodId}/lines/reorder`,
      {
        ids: [ids[0]],
      },
    );
    expect(partial.status).toBe(422);
    const reordered = await s.ok(
      s.call(s.owner, "POST", `/method/${methodId}/lines/reorder`, {
        ids: [...ids].reverse(),
      }),
    );
    expect(
      reordered.lines.map(
        (line: { component: { name: string } }) => line.component.name,
      ),
    ).toEqual(["Y", "X"]);
  });
});

describe("editing the rows of a draft", () => {
  /** A draft with a line, and an operation with a step, a tool, a setting. */
  async function drafted() {
    const s = await scene();
    const top = await s.item("Top");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const nut = await s.item("Nut", { supply: "buy" });
    const jig = await s.item("Jig", { kind: "tool", supply: "buy" });
    const methodId = await s.draft(top.id);
    await s.ok(s.addLine(methodId, bolt.id, { quantity: "4" }));
    const made = await s.ok(
      s.call(s.owner, "POST", `/method/${methodId}/operations`, {
        name: "Weld",
      }),
    );
    const at = `/method-operation/${made.operations[0].id}`;
    const add = (part: string, body: unknown) =>
      s.ok(s.call(s.owner, "POST", `${at}/${part}`, body));
    await add("steps", { kind: "number", label: "Gap", min: "1", max: "2" });
    await add("tools", { toolItemId: jig.id });
    await add("parameters", { key: "Speed", value: "30" });
    const detail = await add("parameters", { key: "Current", value: "120" });
    const [operation] = detail.operations;
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    /** Viewers can't write, others can't find it, a used version is fixed. */
    const guarded = async (method: string, path: string, body?: unknown) => {
      expect((await s.call(s.viewer, method, path, body)).status).toBe(403);
      expect((await s.call(stranger, method, path, body)).status).toBe(404);
    };
    const locked = async (method: string, path: string, body?: unknown) => {
      const res = await s.call(s.owner, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(409);
      expect((await res.json()).code).toBe("METHOD_LOCKED");
    };
    return {
      s,
      top,
      bolt,
      nut,
      methodId,
      line: detail.lines[0],
      operation,
      step: operation.steps[0],
      tool: operation.tools[0],
      speed: operation.parameters[0],
      guarded,
      locked,
    };
  }

  it("changes and removes a BOM line", async () => {
    const d = await drafted();
    const { s } = d;
    const path = `/method-line/${d.line.id}`;
    await d.guarded("PATCH", path, { quantity: "9" });
    await d.guarded("DELETE", path);

    const changed = await s.ok(
      s.call(s.member, "PATCH", path, {
        componentItemId: d.nut.id,
        quantity: "6",
        scrapPercent: "2.5",
        operationId: d.operation.id,
        note: " Torque last ",
        consume: "backflush",
      }),
    );
    expect(changed.lines).toHaveLength(1);
    expect(changed.lines[0]).toMatchObject({
      id: d.line.id,
      component: { id: d.nut.id },
      quantity: "6",
      scrapPercent: "2.5",
      operationId: d.operation.id,
      note: "Torque last",
      consume: "backflush",
    });
    for (const body of [
      { quantity: "0" },
      { scrapPercent: "100" },
      { componentItemId: d.top.id },
      { operationId: "not-an-operation" },
    ]) {
      expect((await s.call(s.owner, "PATCH", path, body)).status).toBe(422);
    }

    await s.ok(s.activate(d.methodId));
    await d.locked("PATCH", path, { quantity: "7" });
    await d.locked("DELETE", path);
    const [kept] = await db
      .select()
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.id, d.line.id));
    expect(Number(kept?.quantity)).toBe(6);

    // A line of a draft goes, and only that line.
    const copy = await s.ok(
      s.call(s.owner, "POST", `/item/${d.top.id}/methods`, {
        fromMethodId: d.methodId,
      }),
    );
    const both = await s.ok(s.addLine(copy.method.id, d.bolt.id));
    const removed = await s.ok(
      s.call(s.member, "DELETE", `/method-line/${both.lines[0].id}`),
    );
    expect(removed.lines.map((row: { id: string }) => row.id)).toEqual([
      both.lines[1].id,
    ]);
  });

  it("changes and removes an operation's step, tool and setting", async () => {
    const d = await drafted();
    const { s } = d;
    const step = `/operation-step/${d.step.id}`;
    const tool = `/operation-tool/${d.tool.id}`;
    const setting = `/operation-parameter/${d.speed.id}`;
    for (const [path, body] of [
      [step, { label: "x" }],
      [tool, { quantity: "3" }],
      [setting, { value: "x" }],
    ] as const) {
      await d.guarded("PATCH", path, body);
      await d.guarded("DELETE", path);
    }

    // Only what is sent changes; the limits must still fit each other.
    const [stepped] = (
      await s.ok(
        s.call(s.member, "PATCH", `/operation-step/${d.step.id}`, {
          max: "3.5",
          unit: "mm",
          required: true,
        }),
      )
    ).operations;
    expect(stepped.steps).toMatchObject([
      { label: "Gap", min: "1", max: "3.5", unit: "mm", required: true },
    ]);
    expect((await s.call(s.owner, "PATCH", step, { min: "4" })).status).toBe(
      422,
    );
    expect(
      (await s.call(s.owner, "PATCH", step, { kind: "list" })).status,
    ).toBe(422);
    // Another kind drops the limits it has no use for.
    const [listed] = (
      await s.ok(
        s.call(s.owner, "PATCH", step, {
          kind: "list",
          options: ["Even", "Uneven"],
        }),
      )
    ).operations;
    expect(listed.steps).toMatchObject([
      { kind: "list", options: ["Even", "Uneven"], min: null, unit: null },
    ]);

    const [tooled] = (
      await s.ok(
        s.call(s.member, "PATCH", `/operation-tool/${d.tool.id}`, {
          quantity: "2",
          note: "Left and right",
        }),
      )
    ).operations;
    expect(tooled.tools).toMatchObject([
      { quantity: "2", note: "Left and right", tool: { name: "Jig" } },
    ]);
    expect(
      (await s.call(s.owner, "PATCH", tool, { quantity: "0" })).status,
    ).toBe(422);

    // Names are unique per operation, ignoring case; its own name is fine.
    expect(
      (await s.call(s.owner, "PATCH", setting, { key: "CURRENT" })).status,
    ).toBe(409);
    const [tuned] = (
      await s.ok(
        s.call(s.member, "PATCH", `/operation-parameter/${d.speed.id}`, {
          key: "SPEED",
          value: "45",
          unit: "cm/min",
        }),
      )
    ).operations;
    expect(tuned.parameters).toMatchObject([
      { key: "SPEED", value: "45", unit: "cm/min" },
      { key: "Current", value: "120" },
    ]);

    // A version in use is fixed; a copy of it is not.
    const copy = (
      await s.ok(
        s.call(s.owner, "POST", `/item/${d.top.id}/methods`, {
          fromMethodId: d.methodId,
        }),
      )
    ).operations[0];
    await s.ok(s.activate(d.methodId));
    for (const [path, body] of [
      [step, { label: "x" }],
      [tool, { quantity: "3" }],
      [setting, { value: "x" }],
    ] as const) {
      await d.locked("PATCH", path, body);
      await d.locked("DELETE", path);
    }
    await s.ok(
      s.call(s.member, "DELETE", `/operation-step/${copy.steps[0].id}`),
    );
    await s.ok(
      s.call(s.member, "DELETE", `/operation-tool/${copy.tools[0].id}`),
    );
    const left = await s.ok(
      s.call(
        s.member,
        "DELETE",
        `/operation-parameter/${copy.parameters[0].id}`,
      ),
    );
    expect(left.operations[0]).toMatchObject({
      id: copy.id,
      steps: [],
      tools: [],
      parameters: [{ key: "Current" }],
    });
    const [active] = (
      await s.ok(s.call(s.viewer, "GET", `/method/${d.methodId}`))
    ).operations;
    expect(active).toMatchObject({
      steps: [{ kind: "list" }],
      tools: [{ quantity: "2" }],
      parameters: [{ key: "SPEED" }, { key: "Current" }],
    });
  });
});

describe("the BOM file and the pickers", () => {
  it("exports the exploded BOM as CSV, level by level", async () => {
    const s = await scene();
    const top = await s.item("Frame");
    const sub = await s.item("Leg");
    const bolt = await s.item("=Bolt, long", { supply: "buy" });
    const subId = await s.draft(sub.id);
    await s.ok(s.addLine(subId, bolt.id, { quantity: "3" }));
    await s.ok(s.activate(subId));
    const topId = await s.draft(top.id);
    await s.ok(s.addLine(topId, sub.id, { quantity: "4", scrapPercent: "20" }));

    const res = await s.call(s.viewer, "GET", `/item/${top.id}/bom.csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain(
      `bom-${top.id}.csv`,
    );
    const rows = (await res.text())
      .replace(/^\uFEFF/, "")
      .trim()
      .split(/\r?\n/)
      .map((row) => row.slice(1, -1).split('","'));
    expect(rows).toEqual([
      [...BOM_CSV_COLUMNS],
      `1|${sub.number}||Leg|part|sub_assembly|4|ea|20.000|4|5||1`.split("|"),
      // Text that a spreadsheet would run as a formula is made safe.
      `2|${bolt.number}||'=Bolt, long|part|bought|3|ea|0.000|12|15||`.split(
        "|",
      ),
    ]);
    const shallow = await s.call(
      s.viewer,
      "GET",
      `/item/${top.id}/bom.csv?depth=1`,
    );
    expect((await shallow.text()).trim().split(/\r?\n/)).toHaveLength(2);

    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect(
      (await s.call(stranger, "GET", `/item/${top.id}/bom.csv`)).status,
    ).toBe(404);
    expect(
      (await s.call(s.owner, "GET", `/item/${top.id}/bom.csv?methodId=none`))
        .status,
    ).toBe(404);
  });

  it("offers active work centers and processes, and only checklists in sight", async () => {
    const s = await scene();
    const workspaceId = s.workspace.id;
    await db.insert(workCenterTable).values([
      { workspaceId, name: "Press 1" },
      { workspaceId, name: "Old press", active: false },
    ]);
    await db.insert(processTable).values([
      { workspaceId, name: "Welding" },
      { workspaceId, name: "Riveting", active: false },
    ]);
    const { project: open } = await createProjectFixture({ workspaceId });
    const { project: secret } = await createProjectFixture({ workspaceId });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, secret.id));
    await db.insert(inspectionChecklistTable).values([
      { workspaceId, projectId: open.id, name: "Weld check" },
      { workspaceId, projectId: secret.id, name: "Secret check" },
      {
        workspaceId,
        projectId: open.id,
        name: "Old check",
        archivedAt: new Date(),
      },
    ]);
    const options = (as: User) =>
      s.call(as, "GET", `/workspace/${workspaceId}/method-options`);
    const names = (rows: { name: string }[]) => rows.map((row) => row.name);

    // Machines and processes belong to Maintenance: none while it is off.
    const without = await s.ok(options(s.member));
    expect(without).toMatchObject({ workCenters: [], processes: [] });
    await db.insert(workspaceAppTable).values({
      workspaceId,
      appKey: "maintenance",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const seen = await s.ok(options(s.member));
    expect(names(seen.workCenters)).toEqual(["Press 1"]);
    expect(names(seen.processes)).toEqual(["Welding"]);
    expect(names(seen.inspectionChecklists)).toEqual(["Weld check"]);
    expect(
      names((await s.ok(options(s.owner))).inspectionChecklists),
    ).toContain("Secret check");

    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect((await options(stranger)).status).toBe(403);
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId,
      role: "no-methods",
      permission: JSON.stringify({ workspace: ["read"], item: ["read"] }),
    });
    const outsider = await addWorkspaceMember(workspaceId, "no-methods");
    expect((await options(outsider)).status).toBe(403);
  });
});

describe("the method lock", () => {
  it("refuses writes to an active version and to an unknown id", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const part = await s.item("Bolt", { supply: "buy" });
    const methodId = await s.draft(top.id);
    await s.ok(s.activate(methodId));
    const res = await s.addLine(methodId, part.id);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: "METHOD_LOCKED",
      reason: "not_draft",
    });
    await expect(
      db.transaction((tx) => assertMethodWritable(tx, { methodId: "missing" })),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("applies release control on a released revision: off, warn with acknowledgement, enforce", async () => {
    const s = await scene();
    const top = await s.item("Top", { revisionStatus: "released" });
    const part = await s.item("Bolt", { supply: "buy" });
    const setControl = (releaseControl: "off" | "warn" | "enforce") =>
      db
        .insert(itemSettingsTable)
        .values({ workspaceId: s.workspace.id, releaseControl })
        .onConflictDoUpdate({
          target: itemSettingsTable.workspaceId,
          set: { releaseControl },
        });

    await setControl("off");
    const methodId = await s.draft(top.id);
    expect((await s.addLine(methodId, part.id)).status).toBe(200);

    await setControl("warn");
    const warned = await s.addLine(methodId, part.id, { quantity: "2" });
    expect(warned.status).toBe(409);
    const answer = await warned.json();
    expect(answer.code).toBe("PREFLIGHT_WARNINGS");
    const codes = answer.problems.map((p: { code: string }) => p.code);
    expect(codes).toContain("item_method.released_revision");
    expect(
      (
        await s.addLine(methodId, part.id, {
          quantity: "2",
          acknowledgedWarnings: codes,
        })
      ).status,
    ).toBe(200);

    await setControl("enforce");
    const refused = await s.addLine(methodId, part.id);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      code: "METHOD_LOCKED",
      reason: "release_enforced",
    });
    const created = await s.call(
      s.owner,
      "POST",
      `/item/${top.id}/methods`,
      {},
    );
    expect(created.status).toBe(409);
  });

  it("freezes a change request's draft in review, and refuses activating it through the item", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const part = await s.item("Bolt", { supply: "buy" });
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Change the bracket",
        status: "to-do",
        columnId: columns.todo.id,
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();
    if (!task) throw new Error("no task");
    const [change] = await db
      .insert(changeRequestTable)
      .values({
        workspaceId: s.workspace.id,
        taskId: task.id,
        number: "CR-00001",
        stage: "draft",
      })
      .returning();
    if (!change) throw new Error("no change");
    const methodId = await s.draft(top.id);
    await db
      .update(itemMethodTable)
      .set({ changeId: change.id })
      .where(eq(itemMethodTable.id, methodId));

    expect((await s.addLine(methodId, part.id)).status).toBe(200);
    const activated = await s.activate(methodId);
    expect(activated.status).toBe(409);
    expect(await activated.json()).toMatchObject({ reason: "change_owned" });

    await db
      .update(changeRequestTable)
      .set({ stage: "in_review" })
      .where(eq(changeRequestTable.id, change.id));
    const frozen = await s.addLine(methodId, part.id);
    expect(frozen.status).toBe(409);
    expect(await frozen.json()).toMatchObject({ reason: "change_frozen" });

    // A change request's release calls the contract itself, which allows it.
    await db.transaction((tx) =>
      activateMethod(tx, { methodId, actorId: s.owner.id }),
    );
    const [row] = await db
      .select()
      .from(itemMethodTable)
      .where(eq(itemMethodTable.id, methodId));
    expect(row?.status).toBe("active");
  });
});

describe("activation", () => {
  it("archives the previous version, repoints parent lines and refuses a repeat", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const sub = await s.item("Sub");
    const subV1 = await s.draft(sub.id);
    await s.ok(s.activate(subV1));
    const topV1 = await s.draft(top.id);
    const withLine = await s.ok(
      s.addLine(topV1, sub.id, { lineType: "sub_assembly" }),
    );
    expect(withLine.lines[0].componentMethod).toMatchObject({ id: subV1 });

    const subV2 = await s.draft(sub.id);
    published.length = 0;
    const result = await s.ok(s.activate(subV2));
    expect(result).toMatchObject({
      method: { id: subV2, status: "active" },
      archivedMethodId: subV1,
      repointedLineCount: 1,
      repointedMethodIds: [topV1],
    });
    const versions = await methodsOf(sub.id);
    expect(
      versions.filter((m) => m.status === "active").map((m) => m.id),
    ).toEqual([subV2]);
    expect(versions.find((m) => m.id === subV1)?.status).toBe("archived");
    const [line] = await db
      .select()
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, topV1));
    expect(line?.componentMethodId).toBe(subV2);

    const repeat = await s.activate(subV2);
    expect(repeat.status).toBe(409);
    expect(await repeat.json()).toMatchObject({
      code: "METHOD_ALREADY_ACTIVE",
    });

    // Events: ids and the version only, never quantities or costs.
    const activatedEvent = published.find(
      (e) => e.type === "item_method.activated",
    );
    expect(activatedEvent?.data).toMatchObject({
      itemId: sub.id,
      methodId: subV2,
    });
    expect(Object.keys(activatedEvent?.data ?? {}).sort()).toEqual(
      [
        "archivedMethodId",
        // publishEvent stamps who started it on every event.
        "initiatorId",
        "itemId",
        "methodId",
        "userId",
        "version",
        "workspaceId",
      ].sort(),
    );
    expect(
      published.some(
        (e) => e.type === "item_method.updated" && e.data.methodId === topV1,
      ),
    ).toBe(true);

    // Restoring the archived version moves the line back.
    await s.ok(s.activate(subV1));
    const [back] = await db
      .select()
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, topV1));
    expect(back?.componentMethodId).toBe(subV1);
  });

  it("moves lines off archived component versions when an old version comes back or is copied", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const sub = await s.item("Sub");
    const subV1 = await s.draft(sub.id);
    await s.ok(s.activate(subV1));
    const topV1 = await s.draft(top.id);
    await s.ok(s.addLine(topV1, sub.id));
    await s.ok(s.activate(topV1));
    const topV2 = (
      await s.ok(
        s.call(s.owner, "POST", `/method/${topV1}/copy`, { toItemId: top.id }),
      )
    ).method.id as string;
    await s.ok(s.activate(topV2));
    // Top v1 is history now, so the new version of Sub leaves its line.
    const subV2 = await s.draft(sub.id);
    await s.ok(s.activate(subV2));
    const pin = async (methodId: string) =>
      (
        await db
          .select()
          .from(itemMethodLineTable)
          .where(eq(itemMethodLineTable.methodId, methodId))
      )[0]?.componentMethodId;
    expect(await pin(topV1)).toBe(subV1);
    expect(await pin(topV2)).toBe(subV2);

    const twin = await s.item("Twin");
    const copy = await s.ok(
      s.call(s.owner, "POST", `/method/${topV1}/copy`, { toItemId: twin.id }),
    );
    expect(await pin(copy.method.id)).toBe(subV2);
    await s.ok(s.activate(topV1));
    expect(await pin(topV1)).toBe(subV2);
  });

  it("leaves exactly one active version when two activations race", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const first = await s.draft(top.id);
    const second = await s.draft(top.id);
    const results = await Promise.allSettled([
      db.transaction((tx) =>
        activateMethod(tx, { methodId: first, actorId: s.owner.id }),
      ),
      db.transaction((tx) =>
        activateMethod(tx, { methodId: second, actorId: s.owner.id }),
      ),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const active = (await methodsOf(top.id)).filter(
      (m) => m.status === "active",
    );
    expect(active).toHaveLength(1);
  });

  it("runs the loop walk again at activation (lock order: CR, BOM lock, methods)", async () => {
    const s = await scene();
    const a = await s.item("A");
    const b = await s.item("B");
    const mA = await s.draft(a.id);
    await s.ok(s.addLine(mA, b.id));
    // A line written behind the API's back, as a stale writer might.
    const mB = await s.draft(b.id);
    await db.insert(itemMethodLineTable).values({
      workspaceId: s.workspace.id,
      methodId: mB,
      parentItemId: b.id,
      componentItemId: a.id,
      quantity: "1",
      unitId: s.units.each.id,
      position: 1,
      lineType: "sub_assembly",
    });
    const res = await s.activate(mB);
    expect(res.status).toBe(422);
    await expect(
      db.transaction((tx) => assertNoCycle(tx, a.id, b.id)),
    ).rejects.toMatchObject({ status: 422 });
  });
});

describe("components that change under a BOM", () => {
  const lineOf = async (methodId: string) =>
    (
      await db
        .select()
        .from(itemMethodLineTable)
        .where(eq(itemMethodLineTable.methodId, methodId))
    )[0];

  it("moves draft lines to the new supply, and leaves active versions alone", async () => {
    const s = await scene();
    const part = await s.item("Part", { supply: "buy" });
    const released = await s.item("Released top");
    const releasedV1 = await s.draft(released.id);
    await s.ok(s.addLine(releasedV1, part.id));
    await s.ok(s.activate(releasedV1));
    const top = await s.item("Top");
    const topDraft = await s.draft(top.id);
    await s.ok(s.addLine(topDraft, part.id));
    const partMethod = await s.draft(part.id);
    await s.ok(s.activate(partMethod));

    published.length = 0;
    await s.ok(
      s.call(s.owner, "PATCH", `/item/${part.id}`, { supply: "make" }),
    );
    expect(await lineOf(topDraft)).toMatchObject({
      lineType: "sub_assembly",
      componentMethodId: partMethod,
    });
    expect((await lineOf(releasedV1))?.lineType).toBe("bought");
    expect(
      published.some(
        (e) => e.type === "item_method.updated" && e.data.methodId === topDraft,
      ),
    ).toBe(true);

    // The next version of the released one starts from today's supply.
    const next = await s.ok(
      s.call(s.owner, "POST", `/method/${releasedV1}/copy`, {
        toItemId: released.id,
      }),
    );
    expect((await lineOf(next.method.id))?.lineType).toBe("sub_assembly");

    await s.ok(s.call(s.owner, "PATCH", `/item/${part.id}`, { supply: "buy" }));
    expect(await lineOf(topDraft)).toMatchObject({
      lineType: "bought",
      componentMethodId: null,
    });
  });

  it("refuses a unit change while BOMs use the item, and names them", async () => {
    const s = await scene();
    const steel = await s.item("Steel", { supply: "buy" });
    const top = await s.item("Top");
    const draft = await s.draft(top.id);
    await s.ok(s.addLine(draft, steel.id, { quantity: "0.5" }));
    const toKg = (acknowledgedWarnings?: string[]) =>
      s.call(s.owner, "PATCH", `/item/${steel.id}`, {
        unitId: s.units.kilogram.id,
        acknowledgedWarnings,
      });
    // Acknowledging changes nothing: it is a refusal, not a warning.
    for (const ack of [undefined, ["item_unit_in_boms"]]) {
      const refused = await toKg(ack);
      expect(refused.status).toBe(422);
      expect((await refused.json()).problems[0]).toMatchObject({
        code: "item_unit_in_boms",
        severity: "block",
        values: { lines: 1, parents: 1, boms: top.number, more: 0 },
      });
    }
    expect(await lineOf(draft)).toMatchObject({ conversionFactor: null });
    const [unchanged] = await db
      .select({ unitId: itemTable.unitId })
      .from(itemTable)
      .where(eq(itemTable.id, steel.id));
    expect(unchanged.unitId).not.toBe(s.units.kilogram.id);

    // Out of every BOM, the unit may change.
    await db
      .delete(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, draft));
    await s.ok(toKg());
  });

  it("warns for an obsolete component, and before retiring one still in use", async () => {
    const s = await scene();
    const bolt = await s.item("Bolt", {
      supply: "buy",
      revisionStatus: "released",
    });
    const top = await s.item("Top");
    const draft = await s.draft(top.id);
    await s.ok(s.addLine(draft, bolt.id));
    const obsolete = (acknowledgedWarnings?: string[]) =>
      s.call(s.owner, "POST", `/item/${bolt.id}/obsolete`, {
        acknowledgedWarnings,
      });
    const asked = await obsolete();
    expect(asked.status).toBe(409);
    expect((await asked.json()).problems[0]).toMatchObject({
      code: "item_still_used",
      values: { lines: 1 },
    });
    await s.ok(obsolete(["item_still_used"]));
    const twin = await s.item("Twin");
    const line = await s.addLine(await s.draft(twin.id), bolt.id);
    expect(line.status).toBe(409);
    expect((await line.json()).problems[0].code).toBe("item_obsolete");
  });

  it("walks into a sub-assembly whose only method is a draft, and marks it", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const sub = await s.item("Sub");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const topDraft = await s.draft(top.id);
    await s.ok(s.addLine(topDraft, sub.id));
    const subDraft = await s.draft(sub.id);
    await s.ok(s.addLine(subDraft, bolt.id));
    const bom = await s.ok(s.call(s.viewer, "GET", `/item/${top.id}/bom`));
    expect(
      bom.nodes.map((node: Record<string, unknown>) => node.itemId),
    ).toEqual([sub.id, bolt.id]);
    expect(bom.nodes[0].method).toMatchObject({
      id: subDraft,
      status: "draft",
    });
  });

  it("moves BOMs to a newly released revision in one confirmed step", async () => {
    const s = await scene();
    const plate = await s.item("Plate", {
      supply: "buy",
      revisionStatus: "released",
    });
    const top = await s.item("Top");
    const topV1 = await s.draft(top.id);
    await s.ok(s.addLine(topV1, plate.id));
    await s.ok(s.activate(topV1));
    const { item: revA } = await s.ok(
      s.call(s.owner, "POST", `/item/${plate.id}/revisions`, {}),
    );
    const use = (as: User, acknowledgedWarnings?: string[]) =>
      s.call(as, "POST", `/item/${revA.id}/use-in-boms`, {
        acknowledgedWarnings,
      });
    // A draft revision can't take over, and a member can't do it at all.
    expect((await use(s.owner)).status).toBe(409);
    await s.ok(s.call(s.owner, "POST", `/item/${revA.id}/release`, {}));
    expect((await use(s.member)).status).toBe(403);
    const detail = await s.ok(s.call(s.owner, "GET", `/item/${revA.id}`));
    expect(detail.outdatedBomLines).toBe(1);
    const asked = await use(s.owner);
    expect(asked.status).toBe(409);
    expect((await asked.json()).problems[0]).toMatchObject({
      code: "item_boms_will_change",
      values: { lines: 1, parents: 1, skipped: 0 },
    });
    expect((await lineOf(topV1))?.componentItemId).toBe(plate.id);
    expect(await s.ok(use(s.owner, ["item_boms_will_change"]))).toEqual({
      updatedLines: 1,
      updatedItems: 1,
      skippedLines: 0,
    });
    expect((await lineOf(topV1))?.componentItemId).toBe(revA.id);
    expect(
      (await s.ok(s.call(s.owner, "GET", `/item/${revA.id}`))).outdatedBomLines,
    ).toBe(0);
  });

  it("releases and uses the revision in BOMs in one step when asked, and only then", async () => {
    const s = await scene();
    const plate = await s.item("Plate", {
      supply: "buy",
      revisionStatus: "released",
    });
    const top = await s.item("Top");
    const topV1 = await s.draft(top.id);
    await s.ok(s.addLine(topV1, plate.id));
    await s.ok(s.activate(topV1));
    const revise = async () =>
      (await s.ok(s.call(s.owner, "POST", `/item/${plate.id}/revisions`, {})))
        .item;
    const revA = await revise();
    // The draft counts what the release dialog's box would move.
    expect(
      (await s.ok(s.call(s.owner, "GET", `/item/${revA.id}`))).outdatedBomLines,
    ).toBe(1);
    // A member can't release, box or no box; nothing moved.
    expect(
      (
        await s.call(s.member, "POST", `/item/${revA.id}/release`, {
          useInBoms: true,
        })
      ).status,
    ).toBe(403);
    expect((await lineOf(topV1))?.componentItemId).toBe(plate.id);

    // Box off: released, the BOM keeps the older revision.
    await s.ok(
      s.call(s.owner, "POST", `/item/${revA.id}/release`, { useInBoms: false }),
    );
    expect((await lineOf(topV1))?.componentItemId).toBe(plate.id);

    // Box on: released and moved together, with no second question.
    const revB = await revise();
    const released = await s.ok(
      s.call(s.owner, "POST", `/item/${revB.id}/release`, { useInBoms: true }),
    );
    expect(released).toMatchObject({
      revisionStatus: "released",
      outdatedBomLines: 0,
    });
    expect((await lineOf(topV1))?.componentItemId).toBe(revB.id);
  });
});

describe("copy and where-used", () => {
  it("copies a method to another item as a draft, and active only with release", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const twin = await s.item("Twin");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const source = await s.draft(top.id);
    await s.ok(s.addLine(source, bolt.id, { quantity: "4" }));
    await s.ok(
      s.call(s.owner, "POST", `/method/${source}/operations`, {
        name: "Assemble",
        setupMinutes: "15",
        runMinutes: "2.5",
      }),
    );
    const copy = await s.ok(
      s.call(s.member, "POST", `/method/${source}/copy`, { toItemId: twin.id }),
    );
    expect(copy.method).toMatchObject({
      itemId: twin.id,
      status: "draft",
      version: 1,
    });
    expect(copy.lines).toHaveLength(1);
    expect(copy.operations[0]).toMatchObject({
      name: "Assemble",
      runMinutes: "2.5",
    });
    const asActive = await s.call(s.member, "POST", `/method/${source}/copy`, {
      toItemId: twin.id,
      status: "active",
    });
    expect(asActive.status).toBe(403);
  });

  it("lists parents and tasks, never from projects hidden from the reader", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const methodId = await s.draft(top.id);
    await s.ok(s.addLine(methodId, bolt.id));
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Build",
        status: "to-do",
        columnId: columns.todo.id,
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();
    if (!task) throw new Error("no task");
    await db.insert(taskItemTable).values({
      workspaceId: s.workspace.id,
      taskId: task.id,
      itemId: bolt.id,
      quantity: "1",
      unitId: s.units.each.id,
      role: "material",
    });
    const used = await s.ok(s.call(s.owner, "GET", `/item/${bolt.id}/used-in`));
    expect(
      used.parents.map((p: { item: { id: string } }) => p.item.id),
    ).toEqual([top.id]);
    expect(used.tasks.map((t: { taskId: string }) => t.taskId)).toEqual([
      task.id,
    ]);
    const hidden = await listWhereUsed(s.workspace.id, bolt.id, {
      hiddenProjectIds: [project.id],
    });
    expect(hidden.tasks).toEqual([]);
    expect(hidden.projects).toEqual([]);
  });
});

describe("restricted projects", () => {
  /** A restricted project only the owner belongs to, with one task. */
  async function restricted(s: Awaited<ReturnType<typeof scene>>) {
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, project.id));
    await db.insert(projectMemberTable).values({
      projectId: project.id,
      userId: s.owner.id,
      role: "member",
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Secret change",
        status: "to-do",
        columnId: columns.todo.id,
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();
    if (!task) throw new Error("no task");
    return { project, task };
  }

  it("leaves a hidden change request unnamed on where-used and the method", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const { project, task } = await restricted(s);
    const [change] = await db
      .insert(changeRequestTable)
      .values({
        workspaceId: s.workspace.id,
        taskId: task.id,
        number: "CR-SECRET",
        stage: "draft",
      })
      .returning();
    if (!change) throw new Error("no change");
    const methodId = await s.draft(top.id);
    await s.ok(s.addLine(methodId, bolt.id));
    await db
      .update(itemMethodTable)
      .set({ changeId: change.id })
      .where(eq(itemMethodTable.id, methodId));

    const seen = await listWhereUsed(s.workspace.id, bolt.id);
    expect(seen.parents[0]?.changeRequest?.number).toBe("CR-SECRET");
    const hidden = await listWhereUsed(s.workspace.id, bolt.id, {
      hiddenProjectIds: [project.id],
    });
    expect(hidden.parents).toHaveLength(1);
    expect(hidden.parents[0]?.changeRequest).toBeNull();
    expect(hidden.changeRequests).toEqual([]);

    const asMember = await s.call(s.member, "GET", `/item/${bolt.id}/used-in`);
    expect(await asMember.text()).not.toContain("CR-SECRET");
    const detail = await s.ok(s.call(s.member, "GET", `/method/${methodId}`));
    expect(detail.changeRequest).toBeNull();
    const list = await s.call(s.member, "GET", `/item/${top.id}/methods`);
    expect(await list.text()).not.toContain("CR-SECRET");
    const asOwner = await s.ok(s.call(s.owner, "GET", `/method/${methodId}`));
    expect(asOwner.changeRequest?.number).toBe("CR-SECRET");
  });

  it("refuses a hidden project's checklist on an operation, and hides its name", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const { project } = await restricted(s);
    const [checklist] = await db
      .insert(inspectionChecklistTable)
      .values({
        workspaceId: s.workspace.id,
        projectId: project.id,
        name: "Secret checklist",
      })
      .returning();
    if (!checklist) throw new Error("no checklist");
    const methodId = await s.draft(top.id);

    const refused = await s.call(
      s.member,
      "POST",
      `/method/${methodId}/operations`,
      { name: "Inspect", inspectionChecklistId: checklist.id },
    );
    expect(refused.status).toBe(422);

    const added = await s.ok(
      s.call(s.owner, "POST", `/method/${methodId}/operations`, {
        name: "Inspect",
        inspectionChecklistId: checklist.id,
      }),
    );
    expect(added.operations[0].inspectionChecklist).toEqual({
      id: checklist.id,
      name: "Secret checklist",
    });
    const operationId = added.operations[0].id as string;

    const asMember = await s.ok(s.call(s.member, "GET", `/method/${methodId}`));
    expect(asMember.operations[0].inspectionChecklist).toEqual({
      id: checklist.id,
      name: null,
    });
    // Saving the operation with the checklist it already has still works.
    const kept = await s.call(
      s.member,
      "PATCH",
      `/method-operation/${operationId}`,
      {
        runMinutes: "5",
        inspectionChecklistId: checklist.id,
      },
    );
    expect(kept.status).toBe(200);
    expect(await kept.text()).not.toContain("Secret checklist");
  });
});

describe("cost roll-up", () => {
  it("needs item_cost:update to run and cost:read to see amounts", async () => {
    const s = await scene();
    const top = await s.item("Top");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const methodId = await s.draft(top.id);
    await s.ok(s.addLine(methodId, bolt.id, { quantity: "4" }));
    await s.ok(
      s.call(s.owner, "POST", `/method/${methodId}/operations`, {
        name: "Assemble",
        runMinutes: "30",
      }),
    );
    await s.ok(s.activate(methodId));
    await db.insert(costRateTable).values({
      workspaceId: s.workspace.id,
      kind: "labour",
      subjectType: "default",
      rateMinor: 6000,
      validFrom: "2000-01-01",
    } as typeof costRateTable.$inferInsert);

    const viewerRun = await s.call(
      s.viewer,
      "POST",
      `/item/${top.id}/cost-rollups`,
      {},
    );
    expect(viewerRun.status).toBe(403);

    const run = await s.ok(
      s.call(s.owner, "POST", `/item/${top.id}/cost-rollups`, {
        lotSize: 1,
        assumedCosts: [{ itemId: bolt.id, unitCostMinor: 25 }],
      }),
    );
    expect(run.amountsHidden).toBe(false);
    expect(run.materialMinor).toBeCloseTo(100);
    expect(run.labourMinor).toBeCloseTo(3000);

    // Report only: the item row carries no cost and nothing else changed.
    const [after] = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, top.id));
    expect(after?.updatedAt.getTime()).toBe(top.updatedAt.getTime());

    const list = await s.ok(
      s.call(s.owner, "GET", `/item/${top.id}/cost-rollups`),
    );
    expect(list.rollups).toHaveLength(1);
    expect(
      (await s.call(s.member, "GET", `/cost-rollup/${run.id}`)).status,
    ).toBe(403);
    // The last run's assumptions are reused when a run leaves them out.
    const again = await s.ok(
      s.call(s.owner, "POST", `/item/${top.id}/cost-rollups`, {}),
    );
    expect(again.materialMinor).toBeCloseTo(100);

    // Without an assumption the item's own cost counts; a typed one wins.
    await db.insert(itemCostTable).values({
      itemId: bolt.id,
      workspaceId: s.workspace.id,
      unitCost: "0.4",
      currency: again.currency,
      source: "manual",
    });
    const known = await s.ok(
      s.call(s.owner, "POST", `/item/${top.id}/cost-rollups`, {
        assumedCosts: [],
      }),
    );
    expect(known.materialMinor).toBeCloseTo(160);
    expect(known.detail.missingCosts).toEqual([]);
    expect(
      known.detail.nodes.find(
        (node: { itemId: string }) => node.itemId === bolt.id,
      ),
    ).toMatchObject({ source: "item_cost", unitCostMinor: 40 });
    const typed = await s.ok(
      s.call(s.owner, "POST", `/item/${top.id}/cost-rollups`, {
        assumedCosts: [{ itemId: bolt.id, unitCostMinor: 25 }],
      }),
    );
    expect(typed.materialMinor).toBeCloseTo(100);
  });
});

describe("CSV import into a draft", () => {
  const send = (
    s: Awaited<ReturnType<typeof scene>>,
    as: User,
    methodId: string,
    kind: "lines" | "operations",
    csv: string,
    dryRun = false,
  ) =>
    s.call(as, "POST", `/method/${methodId}/${kind}/import`, { csv, dryRun });

  it("checks BOM lines first, writes nothing while a row has a problem, then adds and changes lines", async () => {
    const s = await scene();
    const top = await s.item("Frame");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const steel = await s.item("Steel", {
      kind: "material",
      supply: "buy",
      unitId: s.units.kilogram.id,
    });
    const methodId = await s.draft(top.id);
    await s.ok(s.addLine(methodId, bolt.id, { quantity: "4", note: "M8" }));
    await s.ok(
      s.call(s.owner, "POST", `/method/${methodId}/operations`, {
        name: "Weld",
      }),
    );

    // A viewer reads the method but may not import into it.
    expect(
      (await send(s, s.viewer, methodId, "lines", "component,quantity\nX,1"))
        .status,
    ).toBe(403);

    const bad = await s.ok(
      send(
        s,
        s.member,
        methodId,
        "lines",
        [
          "component,quantity,unit,conversion_factor,operation",
          `${steel.number},500,g,,Weld`,
          "NOPE,1,,,",
          `${bolt.number},-2,,,`,
          `${top.number},1,,,`,
          `${steel.number},1,,,Paint`,
        ].join("\n"),
      ),
    );
    expect(bad.committed).toBe(false);
    expect(
      bad.problems.map((p: { row: number; code: string }) => [p.row, p.code]),
    ).toEqual([
      [2, "required"],
      [3, "not_found"],
      [4, "positive_number"],
      [5, "method_refused"],
      [6, "row_repeated"],
    ]);
    const before = await db
      .select()
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, methodId));
    expect(before).toHaveLength(1);

    const csv = [
      "component,quantity,unit,conversion_factor,scrap_percent,operation",
      `${steel.number},500,g,0.001,5,weld`,
      `${bolt.number},6,,,,`,
    ].join("\n");
    const check = await s.ok(send(s, s.member, methodId, "lines", csv, true));
    expect(check).toMatchObject({ problems: [], create: 1, update: 1 });
    published.length = 0;
    const done = await s.ok(send(s, s.member, methodId, "lines", csv));
    expect(done).toMatchObject({ committed: true, created: 1, updated: 1 });
    // One transaction, one change announced.
    expect(
      published.filter((e) => e.type === "item_method.updated"),
    ).toHaveLength(1);
    const detail = await s.ok(s.call(s.owner, "GET", `/method/${methodId}`));
    expect(
      // biome-ignore lint/suspicious/noExplicitAny: loose response body
      detail.lines.map((line: any) => [
        line.component.id,
        line.quantity,
        line.note,
        line.scrapPercent,
      ]),
    ).toEqual([
      // The note column was not in the file, so the note stays.
      [bolt.id, "6", "M8", "0"],
      [steel.id, "500", null, "5"],
    ]);
    expect(detail.lines[1]).toMatchObject({
      conversionFactor: "0.001",
      lineType: "bought",
    });
    expect(detail.lines[1].operationId).toBe(detail.operations[0].id);
  });

  it("adds and changes routing operations by name", async () => {
    const s = await scene();
    const top = await s.item("Frame");
    const [press] = await db
      .insert(workCenterTable)
      .values({ workspaceId: s.workspace.id, name: "Press 1" })
      .returning();
    const methodId = await s.draft(top.id);
    await s.ok(
      s.call(s.owner, "POST", `/method/${methodId}/operations`, {
        name: "Cut",
        instruction: "Mind the burr",
      }),
    );
    const bad = await s.ok(
      send(
        s,
        s.member,
        methodId,
        "operations",
        "name,type,work_center,run_minutes\nBend,folding,Press 9,abc",
      ),
    );
    expect(
      bad.problems.map((p: { column: string }) => p.column).sort(),
    ).toEqual(["run_minutes", "type", "work_center"]);

    const done = await s.ok(
      send(
        s,
        s.member,
        methodId,
        "operations",
        "name,type,work_center,setup_minutes,run_minutes\ncut,process,press 1,15,2\nInspect,inspection,,0,0.5",
      ),
    );
    expect(done).toMatchObject({ committed: true, created: 1, updated: 1 });
    const detail = await s.ok(s.call(s.owner, "GET", `/method/${methodId}`));
    expect(
      // biome-ignore lint/suspicious/noExplicitAny: loose response body
      detail.operations.map((operation: any) => [
        operation.name,
        operation.type,
        operation.workCenter?.id ?? null,
        operation.setupMinutes,
        operation.runMinutes,
        operation.instruction,
      ]),
    ).toEqual([
      ["Cut", "process", press?.id ?? "", "15", "2", "Mind the burr"],
      ["Inspect", "inspection", null, "0", "0.5", null],
    ]);
  });

  it("reads decimal commas of a file split by semicolons", async () => {
    const s = await scene();
    const top = await s.item("Frame");
    const steel = await s.item("Steel", {
      kind: "material",
      supply: "buy",
      unitId: s.units.kilogram.id,
    });
    const methodId = await s.draft(top.id);
    const csv = `component;quantity;scrap_percent\n${steel.number};0,125;2,5`;
    await s.ok(send(s, s.member, methodId, "lines", csv));
    const [line] = (await s.ok(s.call(s.owner, "GET", `/method/${methodId}`)))
      .lines;
    expect([line.quantity, line.scrapPercent].map(Number)).toEqual([
      0.125, 2.5,
    ]);
    // In a file split by commas it could be a thousand: said, not guessed.
    const unclear = `component,quantity\n${steel.number},"1,234"`;
    const report = await s.ok(
      send(s, s.member, methodId, "lines", unclear, true),
    );
    expect(report.problems).toEqual([
      expect.objectContaining({ column: "quantity", code: "not_number" }),
    ]);
  });

  it("refuses an import into a method that is not a draft", async () => {
    const s = await scene();
    const top = await s.item("Frame");
    const methodId = await s.draft(top.id);
    await s.ok(s.activate(methodId));
    const res = await send(s, s.owner, methodId, "operations", "name\nCut");
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "METHOD_LOCKED" });
  });
});

describe("contract signatures Lanes G and J call", () => {
  it("keeps the pinned names", async () => {
    const lock = await import("../../apps/api/src/item-method/lock");
    const activate = await import("../../apps/api/src/item-method/activate");
    const copy = await import("../../apps/api/src/item-method/copy");
    const explode = await import("../../apps/api/src/item-method/explode");
    const whereUsed = await import("../../apps/api/src/item-method/where-used");
    const cycle = await import("../../apps/api/src/item-method/cycle");
    expect(typeof lock.assertMethodWritable).toBe("function");
    expect(typeof activate.activateMethod).toBe("function");
    expect(typeof copy.copyMethod).toBe("function");
    expect(typeof explode.explodeBom).toBe("function");
    expect(typeof whereUsed.listWhereUsed).toBe("function");
    expect(typeof cycle.assertNoCycle).toBe("function");
  });
});
