import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { and, eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  customerTable,
  itemConfigurationTable,
  itemConfigurationUseTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  plannedOrderTable,
  priceListItemTable,
  priceListTable,
  projectTable,
  salesOrderLineTable,
  salesQuoteTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { activateMethodVersion } from "../../apps/api/src/item-method/methods";
import { convertPlannedOrders } from "../../apps/api/src/planning/convert";
import { plan } from "../../apps/api/src/planning/engine";
import { loadPlanFacts } from "../../apps/api/src/planning/load";
import {
  startExportRunner,
  stopExportRunner,
} from "../../apps/api/src/task-export/runner";
import { settleWorkspaceRestores } from "../../apps/api/src/workspace-backup/restore/runs";
import { defaultRolePayloads } from "../../packages/permissions/src";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";
import { productionScene } from "./helpers/production";
import { drainExports } from "./helpers/task-exports";

// Configurator and engineering: roles and app gates,
// configurable items and the rule engine through the API, configured work
// orders (frozen and reused, hidden projects 404), the engineering BOM and
// the manufacturing BOM it builds, compliance roll-up, formulas with
// by-products, and the idempotent import. Events carry ids only.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

const published: { type: string; data: Json }[] = [];

beforeAll(async () => {
  for (const type of [
    "configurator.family_changed",
    "configurator.configuration_applied",
    "engineering.ebom_changed",
    "engineering.imported",
    "compliance.declaration_changed",
  ]) {
    await subscribeToEvent<Json>(type, async (data) => {
      published.push({ type, data });
    });
  }
});

let storageDir = "";
beforeEach(async () => {
  stopExportRunner();
  await resetTestDatabase();
  published.length = 0;
  storageDir = await mkdtemp(nodePath.join(tmpdir(), "margaya-configurator-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
  vi.stubEnv("S3_ENDPOINT", "");
  vi.stubEnv("S3_BUCKET", "");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

afterAll(() => {
  startExportRunner();
});

async function scene(apps: string[] = []) {
  const base = await productionScene({ apps });
  const owner = base.user as User;
  const admin = (await addWorkspaceMember(base.workspaceId, "admin")) as User;
  const member = (await addWorkspaceMember(base.workspaceId, "member")) as User;
  const viewer = (await addWorkspaceMember(base.workspaceId, "viewer")) as User;
  const { app } = createApp();
  const call = async (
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
  const ok = async <T = Json>(
    response: Response | Promise<Response>,
  ): Promise<T> => {
    const res = await response;
    if (res.status !== 200)
      throw new Error(`${res.status}: ${await res.text()}`);
    return (await res.json()) as T;
  };
  const c = "/configurator";
  const ws = `${c}/${base.workspaceId}`;
  return { ...base, owner, admin, member, viewer, call, ok, c, ws };
}

type Scene = Awaited<ReturnType<typeof scene>>;

/** BRACKET asks Length and Material; STEEL's quantity is length / 1000. */
async function configurable(s: Scene) {
  const path = `${s.c}/item/${s.itemId}`;
  await s.ok(s.call(s.admin, "POST", path));
  await s.ok(
    s.call(s.admin, "PUT", `${path}/parameters`, {
      key: "length",
      label: "Length",
      type: "number",
      unit: "mm",
      min: "100",
      max: "4000",
    }),
  );
  const family = await s.ok(
    s.call(s.admin, "PUT", `${path}/parameters`, {
      key: "material",
      label: "Material",
      type: "choice",
      options: ["Steel", "Aluminium"],
      defaultValue: "Steel",
    }),
  );
  const length = family.parameters.find((p: Json) => p.key === "length");
  await s.ok(
    s.call(s.admin, "PUT", `${path}/rules`, {
      kind: "line",
      componentItemId: s.materialId,
      expressions: { quantity: "length / 1000" },
    }),
  );
  await s.ok(
    s.call(s.admin, "PUT", `${path}/rules`, {
      kind: "allowed",
      parameterId: length.id,
      expressions: { when: 'material = "Steel"', min: "500", max: "3000" },
      message: "Steel from 500 to 3000",
    }),
  );
  await s.ok(
    s.call(s.admin, "PUT", `${path}/rules`, {
      kind: "price",
      label: "Long",
      expressions: { when: "length > 2000", amount: "15" },
    }),
  );
  return path;
}

describe("roles and gates", () => {
  it("lets members read and only admins change a family", async () => {
    const s = await scene();
    const path = `${s.c}/item/${s.itemId}`;
    expect((await s.call(s.member, "POST", path)).status).toBe(403);
    expect((await s.call(s.viewer, "POST", path)).status).toBe(403);
    await configurable(s);
    for (const who of [s.member, s.viewer]) {
      const family = await s.ok(s.call(who, "GET", path));
      expect(family.configurable).toBe(true);
      expect(family.rules).toHaveLength(3);
    }
    expect(
      (
        await s.call(s.member, "PUT", `${path}/parameters`, {
          key: "x",
          label: "X",
          type: "number",
        })
      ).status,
    ).toBe(403);
  });

  it("refuses an allowed choice the question doesn't have", async () => {
    const s = await scene();
    const path = await configurable(s);
    const family = await s.ok(s.call(s.admin, "GET", path));
    const rule = (options: string[]) =>
      s.call(s.admin, "PUT", `${path}/rules`, {
        kind: "allowed",
        parameterId: family.parameters.find((p: Json) => p.key === "material")
          .id,
        expressions: { when: "length > 3000" },
        options,
      });
    const refused = await rule(["steel", "Brass"]);
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("Brass");
    expect((await s.ok(rule(["steel"]))).rules.at(-1).options).toEqual([
      "Steel",
    ]);
  });

  it("hides price rules from who can't see sales prices", async () => {
    const s = await scene();
    const path = await configurable(s);
    const priceRule = (family: Json) =>
      family.rules.find((rule: Json) => rule.kind === "price");
    const full = await s.ok(s.call(s.admin, "GET", path));
    expect(priceRule(full)).toMatchObject({
      label: "Long",
      hidden: false,
      expressions: { when: "length > 2000", amount: "15" },
    });

    const seen = await s.ok(s.call(s.viewer, "GET", path));
    expect(priceRule(seen)).toMatchObject({
      label: null,
      hidden: true,
      expressions: {},
      message: null,
    });
    expect(JSON.stringify(seen)).not.toMatch(/Long|2000|"15"/);
    // The other rules stay readable.
    expect(seen.rules.filter((rule: Json) => rule.kind !== "price")).toEqual(
      full.rules.filter((rule: Json) => rule.kind !== "price"),
    );

    const preview = await s.ok(
      s.call(s.viewer, "POST", `${path}/preview`, {
        answers: { length: 2500 },
      }),
    );
    expect(preview.priceLines).toBeNull();
    expect(preview.priceAdjustment).toBeNull();
    expect(JSON.stringify(preview)).not.toContain("Long");

    const order = await s.ok(
      s.call(s.owner, "POST", `/production/${s.workspaceId}/orders`, {
        itemId: s.itemId,
        quantity: "1",
      }),
    );
    const at = `${s.ws}/orders/${order.id}/configuration`;
    await s.ok(s.call(s.owner, "POST", at, { answers: { length: 2500 } }));
    const saved = await s.ok(s.call(s.viewer, "GET", at));
    expect(saved.priceLines).toBeNull();
    expect(saved.priceAdjustment).toBeNull();

    // A role that edits families but can't see prices: no price rule is
    // written, replaced or removed blindly, and the answer hides it too.
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "viewer",
      permission: JSON.stringify({
        ...defaultRolePayloads.viewer,
        configurator: ["read", "update"],
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const ruleId = priceRule(full).id;
    const lineRule = full.rules.find((rule: Json) => rule.kind === "line");
    const line = {
      kind: "line",
      componentItemId: s.materialId,
      expressions: { quantity: "length / 500" },
    };
    for (const [method, to, body] of [
      ["PUT", `${path}/rules`, { kind: "price", expressions: { amount: "1" } }],
      ["PUT", `${path}/rules`, { ...line, ruleId }],
      ["DELETE", `${path}/rules/${ruleId}`, undefined],
    ] as const) {
      expect((await s.call(s.viewer, method, to, body)).status).toBe(403);
    }
    const written = await s.ok(
      s.call(s.viewer, "PUT", `${path}/rules`, {
        ...line,
        ruleId: lineRule.id,
      }),
    );
    expect(priceRule(written).hidden).toBe(true);
    expect(priceRule(await s.ok(s.call(s.admin, "GET", path)))).toMatchObject({
      label: "Long",
      expressions: { amount: "15" },
    });
  });

  it("answers 404 outside the workspace and 403 with Items off", async () => {
    const s = await scene();
    const other = await createWorkspaceMember({ role: "owner" });
    expect(
      (await s.call(other.user as User, "GET", `${s.c}/item/${s.itemId}`))
        .status,
    ).toBe(404);
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, s.workspaceId));
    expect(
      (await s.call(s.owner, "GET", `${s.c}/item/${s.itemId}`)).status,
    ).toBe(403);
  });

  it("refuses a rule that is not a valid expression", async () => {
    const s = await scene();
    const path = `${s.c}/item/${s.itemId}`;
    await s.ok(s.call(s.admin, "POST", path));
    const res = await s.call(s.admin, "PUT", `${path}/rules`, {
      kind: "price",
      expressions: { amount: "process.exit(1)" },
    });
    expect(res.status).toBe(400);
  });

  it("lists the configurable items with how much each asks", async () => {
    const s = await scene();
    const list = `${s.ws}/families`;
    expect(await s.ok(s.call(s.viewer, "GET", list))).toEqual([]);
    await configurable(s);
    const families = await s.ok<Json[]>(s.call(s.viewer, "GET", list));
    expect(families).toMatchObject([
      {
        itemId: s.itemId,
        number: "BRACKET",
        parameterCount: 2,
        ruleCount: 3,
      },
    ]);
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect((await s.call(stranger, "GET", list)).status).toBe(403);
    await s.ok(s.call(s.admin, "DELETE", `${s.c}/item/${s.itemId}`));
    expect(await s.ok(s.call(s.admin, "GET", list))).toEqual([]);
  });

  it("adds, renames and deletes a question group, keeping its questions", async () => {
    const s = await scene();
    const groups = `${s.c}/item/${s.itemId}/groups`;
    // Only on a configurable item.
    expect((await s.call(s.admin, "PUT", groups, { name: "Size" })).ok).toBe(
      false,
    );
    const path = await configurable(s);
    await s.ok(s.call(s.admin, "PUT", groups, { name: "Size" }));
    const made = await s.ok(
      s.call(s.admin, "PUT", groups, { name: " Looks " }),
    );
    expect(made.groups).toMatchObject([
      { name: "Size", position: 0 },
      { name: "Looks", position: 1 },
    ]);
    const [size] = made.groups;
    const renamed = await s.ok(
      s.call(s.admin, "PUT", groups, {
        groupId: size.id,
        name: "Dimensions",
        position: 5,
      }),
    );
    expect(renamed.groups.map((group: Json) => group.name)).toEqual([
      "Looks",
      "Dimensions",
    ]);
    const length = made.parameters.find((p: Json) => p.key === "length");
    const placed = await s.ok(
      s.call(s.admin, "PUT", `${path}/parameters`, {
        parameterId: length.id,
        key: "length",
        label: "Length",
        type: "number",
        groupId: size.id,
      }),
    );
    const lengthOf = (family: Json) =>
      family.parameters.find((p: Json) => p.id === length.id);
    expect(lengthOf(placed).groupId).toBe(size.id);

    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    const one = `${s.c}/item/${s.itemId}/groups/${size.id}`;
    for (const [as, status] of [
      [s.member, 403],
      [stranger, 404],
    ] as const) {
      expect((await s.call(as, "PUT", groups, { name: "x" })).status).toBe(
        status,
      );
      expect((await s.call(as, "DELETE", one)).status).toBe(status);
    }
    expect(
      (await s.call(s.admin, "PUT", groups, { groupId: "none", name: "x" }))
        .status,
    ).toBe(404);
    expect((await s.call(s.admin, "PUT", groups, { name: "  " })).status).toBe(
      400,
    );

    const left = await s.ok(s.call(s.admin, "DELETE", one));
    expect(left.groups.map((group: Json) => group.name)).toEqual(["Looks"]);
    expect(left.parameters).toHaveLength(2);
    expect(lengthOf(left).groupId).toBeNull();
    expect((await s.call(s.admin, "DELETE", one)).status).toBe(404);
  });
});

describe("configurations", () => {
  it("previews, then freezes a work order's materials and reuses the same answers", async () => {
    const s = await scene();
    const path = await configurable(s);
    const preview = await s.ok(
      s.call(s.member, "POST", `${path}/preview`, {
        answers: { length: 3500 },
      }),
    );
    expect(preview.problems.map((p: Json) => p.message)).toEqual([
      "Steel from 500 to 3000",
    ]);
    const good = await s.ok(
      s.call(s.member, "POST", `${path}/preview`, {
        answers: { length: 2500 },
      }),
    );
    expect(good.problems).toEqual([]);
    expect(good.bom[0].quantity).toBe("2.5");
    expect(good.priceAdjustment).toBe("15");

    const order = await s.ok(
      s.call(s.owner, "POST", `/production/${s.workspaceId}/orders`, {
        itemId: s.itemId,
        quantity: "2",
      }),
    );
    const at = `${s.ws}/orders/${order.id}/configuration`;
    expect(await s.ok(s.call(s.owner, "GET", at))).toBeNull();
    // A viewer may read the order but not configure it.
    expect(
      (await s.call(s.viewer, "POST", at, { answers: { length: 2500 } }))
        .status,
    ).toBe(403);
    const first = await s.ok(
      s.call(s.owner, "POST", at, { answers: { length: 2500 } }),
    );
    const materials = await db
      .select()
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, order.id));
    expect(materials).toHaveLength(1);
    expect(Number(materials[0]?.quantityPer)).toBe(2.5);

    const again = await s.ok(
      s.call(s.owner, "POST", at, {
        answers: { length: "2500", material: "steel" },
      }),
    );
    expect(again.id).toBe(first.id);
    expect(await db.select().from(itemConfigurationTable)).toHaveLength(1);

    // Events say which records, never the answers or the price.
    const applied = published.find(
      (e) => e.type === "configurator.configuration_applied",
    );
    for (const key of Object.keys(applied?.data ?? { missing: true })) {
      expect([
        "workspaceId",
        "itemId",
        "configurationId",
        "recordType",
        "recordId",
        "userId",
        "initiatorId",
      ]).toContain(key);
    }

    // Clearing gives the draft its method again.
    await s.ok(s.call(s.owner, "DELETE", at));
    expect(await s.ok(s.call(s.owner, "GET", at))).toBeNull();
  });

  it("hides the configuration of an order in a project the caller can't see", async () => {
    const s = await scene();
    await configurable(s);
    const order = await s.ok(
      s.call(s.owner, "POST", `/production/${s.workspaceId}/orders`, {
        itemId: s.itemId,
        quantity: "1",
      }),
    );
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    const at = `${s.ws}/orders/${order.id}/configuration`;
    expect((await s.call(s.member, "GET", at)).status).toBe(404);
    expect(
      (await s.call(s.member, "GET", `${s.ws}/orders/${order.id}/outputs`))
        .status,
    ).toBe(404);
  });

  it("stops configuring and keeps frozen configurations", async () => {
    const s = await scene();
    const path = await configurable(s);
    const order = await s.ok(
      s.call(s.owner, "POST", `/production/${s.workspaceId}/orders`, {
        itemId: s.itemId,
        quantity: "1",
      }),
    );
    await s.ok(
      s.call(s.owner, "POST", `${s.ws}/orders/${order.id}/configuration`, {
        answers: { length: 1000 },
      }),
    );
    const family = await s.ok(s.call(s.admin, "DELETE", path));
    expect(family.configurable).toBe(false);
    expect(family.parameters).toEqual([]);
    expect(
      await s.ok(
        s.call(s.owner, "GET", `${s.ws}/orders/${order.id}/configuration`),
      ),
    ).not.toBeNull();
  });
});

describe("quote lines", () => {
  it("prices a draft line at the list price plus the rules, and hides prices from viewers", async () => {
    const s = await scene(["sales"]);
    await configurable(s);
    const { workspaceId } = s;
    const [customer] = await db
      .insert(customerTable)
      .values({
        workspaceId,
        number: "CU-1",
        name: "Northwind",
        currency: "USD",
      })
      .returning();
    const [list] = await db
      .insert(priceListTable)
      .values({
        workspaceId,
        name: "Standard",
        currency: "USD",
        isDefault: true,
      })
      .returning();
    const quotes = `/sales/${workspaceId}/quotes`;
    const created = await s.call(s.owner, "POST", quotes, {
      customerId: customer?.id,
      lines: [{ itemId: s.itemId, breaks: [{ quantity: "10" }] }],
    });
    expect(created.status, await created.clone().text()).toBeLessThan(300);
    const { id } = (await created.json()) as Json;
    const quote = async () => s.ok(s.call(s.owner, "GET", `${quotes}/${id}`));
    const line = (await quote()).lines[0];
    const all = `${s.ws}/quotes/${id}/configurations`;
    const at = `${s.ws}/quotes/${id}/lines/${line.id}/configuration`;
    const answers = { length: 2500 };

    expect((await s.call(s.viewer, "POST", at, { answers })).status).toBe(403);
    // No list price: the line stays unpriced, never zero plus the rules.
    const unlisted = await s.ok(s.call(s.owner, "POST", at, { answers }));
    expect(unlisted.priced).toBe(false);
    expect((await quote()).lines[0].breaks[0].priceSource).toBeNull();

    await db.insert(priceListItemTable).values({
      workspaceId,
      priceListId: list?.id ?? "",
      itemId: s.itemId,
      minQuantity: "1",
      unitPrice: "100",
    });
    const done = await s.ok(s.call(s.owner, "POST", at, { answers }));
    expect(done.priced).toBe(true);
    expect(done.configuration.priceAdjustment).toBe("15");
    expect(Number((await quote()).lines[0].breaks[0].unitPrice)).toBe(115);

    const seen = await s.ok(s.call(s.viewer, "GET", all));
    expect(seen[line.id].answers.length).toBe(
      done.configuration.answers.length,
    );
    expect(seen[line.id].priceAdjustment).toBeNull();
    expect(seen[line.id].priceLines).toBeNull();

    const other = await createWorkspaceMember({ role: "owner" });
    expect((await s.call(other.user as User, "GET", all)).status).toBe(403);

    await db
      .update(salesQuoteTable)
      .set({ status: "sent" })
      .where(eq(salesQuoteTable.id, id));
    expect((await s.call(s.owner, "POST", at, { answers })).status).toBe(409);

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, workspaceId),
          eq(workspaceAppTable.appKey, "sales"),
        ),
      );
    expect((await s.call(s.owner, "GET", all)).status).toBe(403);
  });
});

describe("engineering BOM", () => {
  it("builds the manufacturing BOM and asks for a review after a change", async () => {
    const s = await scene();
    const bolt = await s.item("BOLT", { supply: "buy" });
    const path = `${s.c}/item/${s.itemId}/ebom`;
    expect(
      (
        await s.call(s.viewer, "POST", `${path}/lines`, {
          componentItemId: bolt,
          quantity: "4",
        })
      ).status,
    ).toBe(403);
    await s.ok(s.call(s.member, "POST", `${path}/from-method`));
    const line = await s.ok(
      s.call(s.member, "POST", `${path}/lines`, {
        componentItemId: bolt,
        quantity: "4",
      }),
    );
    expect(line.lines).toHaveLength(2);
    const built = await s.ok(s.call(s.member, "POST", `${path}/build`, {}));
    expect(built.version).toBe(2);
    let view = await s.ok(s.call(s.viewer, "GET", path));
    expect(view.reviewNeeded).toBe(false);
    expect(view.compare.every((row: Json) => row.status === "same")).toBe(true);

    const boltLine = view.lines.find(
      (row: Json) => row.componentItemId === bolt,
    );
    await s.ok(
      s.call(s.member, "PATCH", `${path}/lines/${boltLine.id}`, {
        quantity: "6",
      }),
    );
    view = await s.ok(s.call(s.viewer, "GET", path));
    expect(view.reviewNeeded).toBe(true);
    expect(
      view.compare.find((row: Json) => row.componentItemId === bolt).status,
    ).toBe("quantity");
    const reviews = await s.ok(s.call(s.viewer, "GET", `${s.ws}/ebom-reviews`));
    expect(reviews.map((row: Json) => row.itemId)).toEqual([s.itemId]);

    await s.ok(s.call(s.member, "POST", `${path}/reviewed`));
    expect(await s.ok(s.call(s.viewer, "GET", `${s.ws}/ebom-reviews`))).toEqual(
      [],
    );

    // Saving a line as it is asks for nothing.
    await s.ok(
      s.call(s.member, "PATCH", `${path}/lines/${boltLine.id}`, {
        quantity: "6.0",
      }),
    );
    expect(await s.ok(s.call(s.viewer, "GET", `${s.ws}/ebom-reviews`))).toEqual(
      [],
    );

    // Leaving a line out takes it out of the next build.
    await s.ok(
      s.call(s.member, "PATCH", `${path}/lines/${boltLine.id}`, {
        mbomAction: "leave_out",
      }),
    );
    await s.ok(s.call(s.member, "POST", `${path}/build`, {}));
    view = await s.ok(s.call(s.viewer, "GET", path));
    expect(view.compare.map((row: Json) => row.componentItemId)).not.toContain(
      bolt,
    );
  });
});

describe("compliance", () => {
  it("rolls declarations up and lets only who edits items declare", async () => {
    const s = await scene();
    const lead = await s.ok(
      s.call(s.admin, "PUT", `${s.ws}/substances`, {
        regulation: "rohs",
        name: "Lead",
        casNumber: "7439-92-1",
      }),
    );
    expect(
      (
        await s.call(s.member, "PUT", `${s.ws}/substances`, {
          regulation: "rohs",
          name: "Tin",
        })
      ).status,
    ).toBe(403);
    const leadId = lead.find((row: Json) => row.name === "Lead").id;
    expect(
      (
        await s.call(s.viewer, "PUT", `${s.ws}/declarations`, {
          regulation: "rohs",
          itemId: s.materialId,
          status: "compliant",
        })
      ).status,
    ).toBe(403);
    const exempt = (ppm?: string) =>
      s.call(s.member, "PUT", `${s.ws}/declarations`, {
        regulation: "rohs",
        itemId: s.materialId,
        status: "exempt",
        exemption: "6(c)",
        substances: [{ substanceId: leadId, ppm }],
      });
    for (const wrong of ["1000000.001", "-1", "0.0001", "a lot"]) {
      expect((await exempt(wrong)).status).toBe(400);
    }
    await s.ok(exempt("1000000"));
    await s.ok(exempt("0.5"));
    const [declared] = await s.ok<Json[]>(
      s.call(s.viewer, "GET", `${s.c}/item/${s.materialId}/declarations`),
    );
    expect(declared?.substances[0].ppm).toBe("0.5");
    let report = await s.ok(
      s.call(s.viewer, "GET", `${s.c}/item/${s.itemId}/compliance`),
    );
    const rohs = report.regulations.find((r: Json) => r.regulation === "rohs");
    expect(rohs.status).toBe("exempt");
    expect(rohs.nodes[0]).toMatchObject({
      source: "components",
      substances: ["Lead"],
    });
    expect(
      report.regulations.find((r: Json) => r.regulation === "reach").status,
    ).toBe("unknown");
    // A substance in use can't be deleted.
    expect(
      (await s.call(s.admin, "DELETE", `${s.ws}/substances/${leadId}`)).status,
    ).toBe(409);

    const csv = await s.call(
      s.viewer,
      "GET",
      `${s.c}/item/${s.itemId}/compliance/export`,
    );
    expect(csv.status).toBe(200);
    expect(await csv.text()).toContain("Lead");

    const [declaration] = await s.ok<Json[]>(
      s.call(s.viewer, "GET", `${s.c}/item/${s.materialId}/declarations`),
    );
    await s.ok(
      s.call(s.member, "DELETE", `${s.ws}/declarations/${declaration?.id}`),
    );
    report = await s.ok(
      s.call(s.viewer, "GET", `${s.c}/item/${s.itemId}/compliance`),
    );
    expect(
      report.regulations.find((r: Json) => r.regulation === "rohs").status,
    ).toBe("unknown");
  });
});

describe("formulas", () => {
  it("scales a batch and copies by-products onto new work orders", async () => {
    const s = await scene();
    const slag = await s.item("SLAG", { kind: "material" });
    const path = `${s.c}/item/${s.itemId}/formula`;
    expect(
      (await s.call(s.viewer, "PUT", path, { batchSize: "10" })).status,
    ).toBe(403);
    await s.ok(s.call(s.member, "PUT", path, { batchSize: "10" }));
    await s.ok(
      s.call(s.member, "PUT", `${path}/outputs`, {
        outputItemId: slag,
        kind: "by_product",
        quantity: "0.5",
      }),
    );
    const scaled = await s.ok(s.call(s.viewer, "GET", `${path}?quantity=25`));
    expect(scaled.formula.batches).toBe("2.5");
    expect(scaled.formula.outputs[0]).toMatchObject({
      kind: "by_product",
      quantity: "1.25",
    });

    const order = await s.ok(
      s.call(s.owner, "POST", `/production/${s.workspaceId}/orders`, {
        itemId: s.itemId,
        quantity: "20",
      }),
    );
    const outputs = await s.ok(
      s.call(s.viewer, "GET", `${s.ws}/orders/${order.id}/outputs`),
    );
    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toMatchObject({ itemId: slag, plannedQuantity: "1" });
    // Nothing is received on a draft.
    const receive = await s.call(
      s.owner,
      "POST",
      `${s.ws}/orders/${order.id}/outputs/${outputs[0].id}/receive`,
      {
        quantity: "1",
      },
    );
    expect(receive.status).toBe(409);

    await s.ok(s.call(s.member, "DELETE", path));
    expect((await s.ok(s.call(s.viewer, "GET", path))).formula).toBeNull();
  });
});

/** A customer, and a price list that sells BRACKET at 100. */
/** Backs the workspace up, restores it and answers the copy's id. */
async function restoredCopy(s: Scene): Promise<string> {
  const queued = await s.ok(
    s.call(s.owner, "POST", "/workspace-backup", {
      workspaceId: s.workspaceId,
      includeFiles: false,
    }),
  );
  await drainExports();
  const download = await s.call(
    s.owner,
    "GET",
    `/task-export/${queued.id}/download`,
  );
  expect(download.status).toBe(200);
  const { app } = createApp();
  const started = await app.request(
    "/api/workspace-restore?fileName=backup.zip&dryRun=false&name=Restored",
    {
      method: "POST",
      body: Buffer.from(await download.arrayBuffer()),
      headers: { "Content-Type": "application/zip" },
    },
  );
  expect(started.status, await started.clone().text()).toBe(202);
  const { id } = (await started.json()) as Json;
  await settleWorkspaceRestores();
  const run = await s.ok(s.call(s.owner, "GET", `/workspace-restore/${id}`));
  expect(run.status, JSON.stringify(run)).toBe("completed");
  return run.workspaceId;
}

async function priced(s: Scene) {
  const { workspaceId } = s;
  const [customer] = await db
    .insert(customerTable)
    .values({ workspaceId, number: "CU-1", name: "Northwind", currency: "USD" })
    .returning();
  const [list] = await db
    .insert(priceListTable)
    .values({ workspaceId, name: "Standard", currency: "USD", isDefault: true })
    .returning();
  await db.insert(priceListItemTable).values({
    workspaceId,
    priceListId: list?.id ?? "",
    itemId: s.itemId,
    minQuantity: "1",
    unitPrice: "100",
  });
  return customer?.id ?? "";
}

describe("a configured line from quote to work order", () => {
  // Steel leaves out the PRIMER line and the Paint step; Aluminium has both.
  async function optional(s: Scene) {
    const path = await configurable(s);
    const primerId = await s.item("PRIMER", { kind: "material" });
    await db.insert(itemMethodLineTable).values({
      workspaceId: s.workspaceId,
      methodId: s.methodId,
      parentItemId: s.itemId,
      componentItemId: primerId,
      quantity: "1",
      unitId: s.unitId,
      lineType: "bought",
      position: 1,
    });
    const expressions = { when: 'material = "Aluminium"' };
    await s.ok(
      s.call(s.admin, "PUT", `${path}/rules`, {
        kind: "line",
        componentItemId: primerId,
        expressions,
      }),
    );
    await s.ok(
      s.call(s.admin, "PUT", `${path}/rules`, {
        kind: "operation",
        operationName: "Paint",
        expressions,
      }),
    );
    return { path, primerId };
  }

  const madeOf = async (workOrderId: string) => {
    const materials = await db
      .select({
        itemId: workOrderMaterialTable.itemId,
        quantityPer: workOrderMaterialTable.quantityPer,
      })
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, workOrderId))
      .orderBy(workOrderMaterialTable.position);
    const operations = await db
      .select({ name: workOrderOperationTable.name })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, workOrderId))
      .orderBy(workOrderOperationTable.position);
    return {
      materials: materials.map((row) => [row.itemId, Number(row.quantityPer)]),
      operations: operations.map((row) => row.name),
    };
  };

  it("keeps the chosen options on copies, the order and its work order", async () => {
    const s = await scene(["sales", "purchasing"]);
    const { primerId } = await optional(s);
    const customerId = await priced(s);
    const sales = `/sales/${s.workspaceId}`;
    /** Accepts the warnings a write asks about, and says which they were. */
    const act = async (method: string, path: string, body: Json = {}) => {
      const first = await s.call(s.owner, method, `${sales}${path}`, body);
      if (first.status !== 409) return { json: await s.ok(first), codes: [] };
      const { problems = [] } = (await first.json()) as Json;
      const codes = problems.map((problem: Json) => problem.code as string);
      const json = await s.ok(
        s.call(s.owner, method, `${sales}${path}`, {
          ...body,
          acknowledgedWarnings: codes,
        }),
      );
      return { json, codes: codes as string[] };
    };
    const key = () => crypto.randomUUID();
    const steel = {
      materials: [[s.materialId, 2.5]],
      operations: ["Cut", "Weld"],
    };

    const { id: quoteId } = (
      await act("POST", "/quotes", {
        customerId,
        lines: [{ itemId: s.itemId, breaks: [{ quantity: "10" }] }],
      })
    ).json;
    const quote = async (id: string) =>
      s.ok(s.call(s.owner, "GET", `${sales}/quotes/${id}`));
    const optionsOf = async (id: string) =>
      Object.values(
        await s.ok(
          s.call(s.owner, "GET", `${s.ws}/quotes/${id}/configurations`),
        ),
      ) as Json[];
    const [line] = (await quote(quoteId)).lines;
    const chosen = (
      await s.ok(
        s.call(
          s.owner,
          "POST",
          `${s.ws}/quotes/${quoteId}/lines/${line.id}/configuration`,
          { answers: { length: 2500 } },
        ),
      )
    ).configuration;

    // A quantity added later costs the list price plus the rules too.
    const { json: wider } = await act(
      "PATCH",
      `/quotes/${quoteId}/lines/${line.id}`,
      {
        breaks: [{ id: line.breaks[0].id, quantity: "10" }, { quantity: "20" }],
      },
    );
    expect(
      wider.lines[0].breaks.map((entry: Json) => Number(entry.unitPrice)),
    ).toEqual([115, 115]);

    // Copies and revisions keep the options.
    const copy = (await act("POST", `/quotes/${quoteId}/copy`)).json;
    expect((await optionsOf(copy.id)).map((row) => row.id)).toEqual([
      chosen.id,
    ]);
    await act("POST", `/quotes/${quoteId}/send`, { idempotencyKey: key() });
    const next = (
      await act("POST", `/quotes/${quoteId}/revise`, { idempotencyKey: key() })
    ).json;
    expect((await optionsOf(next.id)).map((row) => row.id)).toEqual([
      chosen.id,
    ]);

    // Accepted, ordered, made.
    await act("POST", `/quotes/${next.id}/send`, { idempotencyKey: key() });
    const offered = (await quote(next.id)).lines[0];
    await act("POST", `/quotes/${next.id}/accept`, {
      lines: [{ lineId: offered.id, breakId: offered.breaks[0].id }],
    });
    const { id: orderId } = (
      await act("POST", `/quotes/${next.id}/convert`, { idempotencyKey: key() })
    ).json;
    await act("POST", `/orders/${orderId}/confirm`, { idempotencyKey: key() });
    const ordered = (
      await s.ok(s.call(s.owner, "GET", `${sales}/orders/${orderId}`))
    ).lines[0];
    const orderLine = `/orders/${orderId}/lines/${ordered.id}`;

    // The sales order shows them, and prices only to who may see them.
    const onOrder = async (who: User) =>
      (
        await s.ok(
          s.call(who, "GET", `${s.ws}/sales-orders/${orderId}/configurations`),
        )
      )[ordered.id];
    expect(await onOrder(s.owner)).toMatchObject({
      id: chosen.id,
      priceAdjustment: "15",
    });
    expect(await onOrder(s.viewer)).toMatchObject({
      id: chosen.id,
      priceAdjustment: null,
      priceLines: null,
    });

    // Planning asks for the steel of these ten (25, and 10% is lost), and
    // for no primer.
    const { facts } = await loadPlanFacts(db, s.workspaceId);
    expect(
      plan(facts)
        .orders.filter((row) => [s.materialId, primerId].includes(row.itemId))
        .map((row) => [row.itemId, row.quantity]),
    ).toEqual([[s.materialId, 28]]);

    // A planned order names no options, so it may not become this work.
    const [planned] = await db
      .insert(plannedOrderTable)
      .values({
        workspaceId: s.workspaceId,
        itemId: s.itemId,
        siteId: s.siteId,
        kind: "make",
        quantity: "10",
        dueDate: "2030-01-10",
        releaseDate: "2030-01-01",
      })
      .returning();
    const convert = () =>
      convertPlannedOrders({
        workspaceId: s.workspaceId,
        userId: s.owner.id,
        ids: [planned?.id ?? ""],
        rights: {
          makeRefusal: null,
          buyRefusal: null,
          projectId: s.project.id,
        },
      });
    expect((await convert())[0]).toMatchObject({
      outcome: "skipped",
      message: expect.stringContaining("chosen options"),
    });

    const { json: made, codes } = await act("POST", `${orderLine}/make`, {
      as: "work_order",
      quantity: "4",
      idempotencyKey: key(),
    });
    expect(codes).toEqual([]);
    expect(await madeOf(made.workOrderId)).toEqual(steel);
    const at = `${s.ws}/orders/${made.workOrderId}/configuration`;
    expect((await s.ok(s.call(s.owner, "GET", at))).id).toBe(chosen.id);
    // The rest of the line is made the same way, and so is a copy.
    const { json: rest } = await act("POST", `${orderLine}/make`, {
      as: "work_order",
      idempotencyKey: key(),
    });
    expect(await madeOf(rest.workOrderId)).toEqual(steel);
    const twin = await s.ok(
      s.call(
        s.owner,
        "POST",
        `/production/${s.workspaceId}/orders/${made.workOrderId}/duplicate`,
        {},
      ),
    );
    expect(await madeOf(twin.id)).toEqual(steel);
    // All of it is being made: planning may make the plain item again.
    expect((await convert())[0]?.outcome).toBe("converted");

    // Another order with the same line keeps them; another item drops them.
    const again = (await act("POST", `/orders/${orderId}/duplicate`)).json;
    const copied = (
      await s.ok(s.call(s.owner, "GET", `${sales}/orders/${again.id}`))
    ).lines[0];
    const linked = async (recordId: string) =>
      db
        .select({ id: itemConfigurationUseTable.configurationId })
        .from(itemConfigurationUseTable)
        .where(eq(itemConfigurationUseTable.recordId, recordId));
    expect(await linked(copied.id)).toEqual([{ id: chosen.id }]);
    // Back to the list price: the rules still count.
    const relisted = (
      await act("PATCH", `/orders/${again.id}/lines/${copied.id}`, {
        unitPrice: null,
      })
    ).json;
    expect(Number(relisted.lines[0].unitPrice)).toBe(115);
    await act("PATCH", `/orders/${again.id}/lines/${copied.id}`, {
      itemId: primerId,
    });
    expect(await linked(copied.id)).toEqual([]);

    // A plain line of the same item is never made in full without a word.
    const plain = (
      await act("POST", "/orders", {
        customerId,
        lines: [{ itemId: s.itemId, quantity: "1" }],
      })
    ).json;
    await act("POST", `/orders/${plain.id}/confirm`, {
      idempotencyKey: key(),
    });
    const plainLine = (
      await s.ok(s.call(s.owner, "GET", `${sales}/orders/${plain.id}`))
    ).lines[0];
    const full = await act(
      "POST",
      `/orders/${plain.id}/lines/${plainLine.id}/make`,
      { as: "work_order" },
    );
    expect(full.codes).toEqual(["options_not_chosen"]);
    expect(await madeOf(full.json.workOrderId)).toEqual({
      materials: [
        [s.materialId, 2],
        [primerId, 1],
      ],
      operations: ["Cut", "Weld", "Paint"],
    });

    // A backup takes the configuration and every link along, with new ids.
    const usesIn = async (workspaceId: string) =>
      (
        await db
          .select({ type: itemConfigurationUseTable.recordType })
          .from(itemConfigurationUseTable)
          .where(eq(itemConfigurationUseTable.workspaceId, workspaceId))
      )
        .map((row) => row.type)
        .sort();
    const before = await usesIn(s.workspaceId);
    expect(new Set(before)).toEqual(
      new Set(["sales_quote_line", "sales_order_line", "work_order"]),
    );
    const copyId = await restoredCopy(s);
    expect(await usesIn(copyId)).toEqual(before);
    const ofCopy = eq(itemConfigurationTable.workspaceId, copyId);
    const [kept, ...others] = await db
      .select()
      .from(itemConfigurationTable)
      .where(ofCopy);
    expect(others).toEqual([]);
    const [steelCopy] = await db
      .select({ id: itemTable.id })
      .from(itemTable)
      .innerJoin(
        workOrderMaterialTable,
        eq(workOrderMaterialTable.itemId, itemTable.id),
      )
      .innerJoin(
        itemConfigurationUseTable,
        eq(
          itemConfigurationUseTable.recordId,
          workOrderMaterialTable.workOrderId,
        ),
      )
      .where(eq(itemConfigurationUseTable.configurationId, kept?.id ?? ""));
    expect(steelCopy?.id).toBeTruthy();
    expect(steelCopy?.id).not.toBe(s.materialId);
    expect(kept?.id).not.toBe(chosen.id);
    expect(kept?.materials).toMatchObject([
      { itemId: steelCopy?.id, quantityPer: "2.5" },
    ]);
    expect(kept?.answers).toEqual({ length: 2500, material: "Steel" });
    expect(Number(kept?.priceAdjustment)).toBe(15);
    // The restored order reads the same, and its family still has its rules.
    const [lineOfCopy] = await db
      .select({
        id: salesOrderLineTable.id,
        orderId: salesOrderLineTable.orderId,
      })
      .from(salesOrderLineTable)
      .innerJoin(
        itemConfigurationUseTable,
        eq(itemConfigurationUseTable.recordId, salesOrderLineTable.id),
      )
      .where(eq(salesOrderLineTable.workspaceId, copyId));
    const shown = await s.ok(
      s.call(
        s.owner,
        "GET",
        `${s.c}/${copyId}/sales-orders/${lineOfCopy?.orderId}/configurations`,
      ),
    );
    expect(shown[lineOfCopy?.id ?? ""]).toMatchObject({
      id: kept?.id,
      summary: chosen.summary,
    });
    const family = await s.ok(
      s.call(s.owner, "GET", `${s.c}/item/${kept?.itemId}`),
    );
    expect(family.rules).toHaveLength(5);
  });

  it("saves a new configuration when a kit inside the method changes", async () => {
    const s = await scene();
    const { workspaceId } = s;
    await configurable(s);
    const kitId = await s.item("KIT", { supply: "make" });
    const boltId = await s.item("BOLT");
    const nutId = await s.item("NUT");
    const kitMethod = async (version: number, partId: string) => {
      const [method] = await db
        .insert(itemMethodTable)
        .values({
          workspaceId,
          itemId: kitId,
          version,
          status: version === 1 ? "active" : "draft",
          ...(version === 1 ? { activatedAt: new Date() } : {}),
        })
        .returning();
      await db.insert(itemMethodLineTable).values({
        workspaceId,
        methodId: method?.id ?? "",
        parentItemId: kitId,
        componentItemId: partId,
        quantity: "4",
        unitId: s.unitId,
        lineType: "bought",
      });
      return method?.id ?? "";
    };
    const first = await kitMethod(1, boltId);
    const second = await kitMethod(2, nutId);
    await db.insert(itemMethodLineTable).values({
      workspaceId,
      methodId: s.methodId,
      parentItemId: s.itemId,
      componentItemId: kitId,
      componentMethodId: first,
      quantity: "1",
      unitId: s.unitId,
      lineType: "kit",
      position: 1,
    });
    const configure = async () => {
      const order = await s.ok(
        s.call(s.owner, "POST", `/production/${workspaceId}/orders`, {
          itemId: s.itemId,
          quantity: "1",
        }),
      );
      const { id } = await s.ok(
        s.call(s.owner, "POST", `${s.ws}/orders/${order.id}/configuration`, {
          answers: { length: 2500 },
        }),
      );
      const { materials } = await madeOf(order.id);
      return { id, parts: materials.map(([itemId]) => itemId) };
    };
    const before = await configure();
    expect(before.parts).toEqual([s.materialId, boltId]);
    expect((await configure()).id).toBe(before.id);
    await activateMethodVersion({ methodId: second, actorId: s.owner.id });
    const after = await configure();
    expect(after.parts).toEqual([s.materialId, nutId]);
    expect(after.id).not.toBe(before.id);
  });
});

describe("material numbers", () => {
  it("saves the pattern, and clears it", async () => {
    const s = await scene();
    const at = `${s.ws}/settings`;
    const body = (materialNumberPattern: unknown) => ({
      materialNumberPattern,
    });
    expect(
      (await s.call(s.member, "PATCH", at, body("{substance}"))).status,
    ).toBe(403);
    expect(
      await s.ok(s.call(s.admin, "PATCH", at, body("{substance}-{form}"))),
    ).toEqual(body("{substance}-{form}"));
    expect(await s.ok(s.call(s.admin, "GET", at))).toEqual(
      body("{substance}-{form}"),
    );
    expect(await s.ok(s.call(s.admin, "PATCH", at, body(null)))).toEqual(
      body(null),
    );
  });

  it("makes a material item named and numbered after its properties", async () => {
    const s = await scene();
    const property = async (body: Json): Promise<string> =>
      (
        await s.ok<Json[]>(s.call(s.admin, "PUT", `${s.ws}/materials`, body))
      ).find((row) => row.name === body.name)?.id;
    const substanceId = await property({
      kind: "substance",
      code: "ST",
      name: "Steel",
    });
    const formId = await property({ kind: "form", code: "SH", name: "Sheet" });
    const dimensionId = await property({
      kind: "dimension",
      code: "2",
      name: "2 mm",
      parentId: formId,
    });
    const make = (as: User, body: Json) =>
      s.call(as, "POST", `${s.ws}/material-items`, body);

    // Without a pattern it takes the next item number.
    const plain = await s.ok(make(s.member, { substanceId, formId }));
    expect(plain.name).toBe("Steel Sheet");
    expect(plain.number).toBeTruthy();
    await s.ok(
      s.call(s.admin, "PATCH", `${s.ws}/settings`, {
        materialNumberPattern: "{substance}-{form}-{dimension}",
      }),
    );
    const sheet = await s.ok(
      make(s.member, { substanceId, formId, dimensionId }),
    );
    expect(sheet).toMatchObject({
      number: "ST-SH-2",
      name: "Steel Sheet 2 mm",
    });
    const [stored] = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, sheet.id));
    expect(stored).toMatchObject({
      workspaceId: s.workspaceId,
      kind: "material",
      supply: "buy",
    });
    expect(
      await s.ok(s.call(s.viewer, "GET", `${s.c}/item/${sheet.id}/material`)),
    ).toMatchObject({ substanceId, formId, dimensionId });

    // The number is taken, a property is missing, or it is the wrong kind.
    expect(
      (await make(s.member, { substanceId, formId, dimensionId })).status,
    ).toBe(409);
    for (const body of [
      { substanceId, formId },
      { substanceId },
      { substanceId: formId, formId },
    ]) {
      expect((await make(s.member, body)).status).toBe(400);
    }
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    for (const as of [s.viewer, stranger]) {
      expect((await make(as, { substanceId, formId })).status).toBe(403);
    }
  });
});

describe("import", () => {
  it("keeps the operations of the current method, and one waiting draft", async () => {
    const s = await scene();
    await db
      .update(itemTable)
      .set({ externalRef: "PDM-1" })
      .where(eq(itemTable.id, s.itemId));
    await db
      .update(itemTable)
      .set({ externalRef: "PDM-2" })
      .where(eq(itemTable.id, s.materialId));
    const body = {
      items: [{ key: "PDM-3", name: "Cap", unit: "EA" }],
      bomLines: [
        { parentKey: "PDM-1", componentKey: "PDM-2", quantity: "3" },
        { parentKey: "PDM-1", componentKey: "PDM-3", quantity: "2" },
      ],
    };
    const send = async () =>
      (await s.ok(s.call(s.owner, "POST", `${s.ws}/import`, body))).summary;
    expect(await send()).toMatchObject({ boms: 1, failed: 0 });
    const versions = () =>
      db
        .select()
        .from(itemMethodTable)
        .where(eq(itemMethodTable.itemId, s.itemId))
        .orderBy(itemMethodTable.version);
    const draft = (await versions())[1];
    expect(draft?.status).toBe("draft");
    const operations = await db
      .select()
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.methodId, draft?.id ?? ""))
      .orderBy(itemMethodOperationTable.position);
    expect(operations.map((op) => op.name)).toEqual(["Cut", "Weld", "Paint"]);
    const lines = await db
      .select()
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, draft?.id ?? ""))
      .orderBy(itemMethodLineTable.position);
    expect(lines.map((line) => Number(line.quantity))).toEqual([3, 2]);
    // The part that stays is still taken at its step, with its loss.
    expect(lines[0]).toMatchObject({
      componentItemId: s.materialId,
      operationId: operations[0]?.id,
      scrapPercent: "10.000",
    });

    // Not activated yet, sent again: no second draft.
    expect(await send()).toMatchObject({ boms: 0, failed: 0 });
    expect(await versions()).toHaveLength(2);
    await activateMethodVersion({
      methodId: draft?.id ?? "",
      actorId: s.owner.id,
    });
    expect(await send()).toMatchObject({ boms: 0, failed: 0 });
    expect(await versions()).toHaveLength(2);
  });

  it("creates items, a BOM and files once, and changes nothing the second time", async () => {
    const s = await scene();
    const body = {
      items: [
        { key: "PDM-100", name: "Frame", supply: "make", unit: "EA" },
        { key: "PDM-200", name: "Tube", kind: "material", unit: "EA" },
      ],
      bomLines: [
        { parentKey: "PDM-100", componentKey: "PDM-200", quantity: "3" },
      ],
      files: [
        {
          itemKey: "PDM-100",
          fileName: "frame.txt",
          mimeType: "text/plain",
          contentBase64: Buffer.from("drawing").toString("base64"),
        },
      ],
    };
    expect(
      (await s.call(s.viewer, "POST", `${s.ws}/import`, body)).status,
    ).toBe(403);
    const first = await s.ok(s.call(s.owner, "POST", `${s.ws}/import`, body));
    expect(first.summary).toMatchObject({
      created: 2,
      boms: 1,
      files: 1,
      failed: 0,
    });
    const second = await s.ok(s.call(s.owner, "POST", `${s.ws}/import`, body));
    expect(second.summary).toMatchObject({
      created: 0,
      updated: 0,
      boms: 0,
      files: 0,
      failed: 0,
    });
    const frames = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.externalRef, "PDM-100"));
    expect(frames).toHaveLength(1);
    const renamed = await s.ok(
      s.call(s.owner, "POST", `${s.ws}/import`, {
        items: [{ key: "pdm-100", name: "Frame v2" }],
      }),
    );
    expect(renamed.summary.updated).toBe(1);
    const imported = published.filter((e) => e.type === "engineering.imported");
    expect(imported.length).toBeGreaterThan(0);
  });
});
