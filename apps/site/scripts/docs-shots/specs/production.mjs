/**
 * Screenshots for the Production and Lots guides: work orders, one order
 * with its material, costs and production record, the queue, the shop floor,
 * a work instruction, and a batch with its trace and recall
 * (apps/docs/core/manufacturing/production.mdx, production-floor.mdx,
 * work-instructions.mdx and lots.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. The items, orders and batches are fictional.
 * ensureProduction() looks each thing up before it creates it, so a run that
 * stopped half way can simply be repeated.
 */

import { DEMO_USERS, DEMO_WORKSPACE, signIn } from "../../press/seed-demo.mjs";
import { workProject } from "../lib.mjs";

const demo = await ensureProduction();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };
const TABLET = { width: 1024, height: 1180 };
const order = (seed, id, view) =>
  `${ws(seed)}/production/orders/${id}${view ? `?view=${view}` : ""}`;

export default [
  {
    name: "production/orders",
    url: (seed) => `${ws(seed)}/production`,
    ready: "Guide roller, coated",
    viewport: VIEWPORT,
  },
  {
    name: "production/order-page",
    url: (seed) => order(seed, demo.running),
    ready: "Coat the roller",
    viewport: VIEWPORT,
  },
  {
    name: "production/materials",
    url: (seed) => order(seed, demo.running, "materials"),
    ready: "Coating compound",
    viewport: VIEWPORT,
  },
  {
    name: "production/costs",
    url: (seed) => order(seed, demo.done, "costs"),
    ready: "Total",
    viewport: VIEWPORT,
  },
  {
    name: "production/record",
    url: (seed) => order(seed, demo.done, "record"),
    ready: "Guide roller, coated",
    prepare: async (page) => {
      await page.getByRole("button", { name: "Open", exact: true }).click();
      await page.waitForTimeout(800);
    },
    viewport: VIEWPORT,
  },
  {
    name: "production/dashboard",
    // The demo company (pnpm db:seed) has weeks of finished orders to chart.
    account: "demo:elena",
    url: (seed) => `${ws(seed)}/production?tab=dashboard`,
    ready: "Scrap by reason",
    viewport: VIEWPORT,
  },
  {
    name: "production/queue",
    url: (seed) => `${ws(seed)}/production?tab=queue`,
    ready: "Coating line 1",
    viewport: VIEWPORT,
  },
  {
    name: "production/floor",
    url: (seed) => `${ws(seed)}/production/floor?view=mine`,
    ready: "Coat the roller",
    viewport: TABLET,
  },
  {
    name: "production/floor-operation",
    url: (seed) => `${ws(seed)}/production/floor/operations/${demo.operation}`,
    ready: "Coat the roller",
    viewport: TABLET,
  },
  {
    name: "production/instruction",
    url: (seed) => `${ws(seed)}/production/instructions/${demo.instruction}`,
    ready: "Check the coating",
    viewport: VIEWPORT,
  },
  {
    name: "lots/list",
    url: (seed) => `${ws(seed)}/lots`,
    ready: demo.compound.number,
    viewport: VIEWPORT,
  },
  {
    name: "lots/lot-page",
    url: (seed) => `${ws(seed)}/lots/lot/${demo.compound.id}`,
    ready: "Coating compound",
    viewport: VIEWPORT,
  },
  {
    name: "lots/trace",
    url: (seed) => `${ws(seed)}/lots/lot/${demo.compound.id}?view=trace`,
    ready: "Guide roller, coated",
    viewport: VIEWPORT,
  },
  {
    name: "lots/recall",
    url: (seed) => `${ws(seed)}/lots/recalls/${demo.recall}`,
    ready: "Compound may not cure",
    viewport: VIEWPORT,
  },
];

async function ensureProduction() {
  const press = await signIn(DEMO_USERS.press);
  const priya = await signIn(DEMO_USERS.priya);
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  for (const app of [
    "items",
    "inventory",
    "maintenance",
    "costing",
    "lots",
    "production",
  ]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }
  const day = (offset) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  // The floor takes work up to a day after it was done.
  const ago = (hours) => ({
    occurredAt: new Date(Date.now() - hours * 3_600_000).toISOString(),
  });

  const sites = await press.get(`/workspace/${id}/sites`);
  const site =
    sites[0] ??
    (await press.call("POST", `/workspace/${id}/sites`, {
      code: "LDS",
      name: "Leeds plant",
    }));
  const project = await workProject(press, id, "production");
  await press.call("PATCH", `/production/${id}/settings`, {
    defaultProjectId: project.id,
    defaultSiteId: site.id,
    finishShort: "warn",
    startEarly: "warn",
  });

  // ------------------------------------------- work centers and their rates
  const answer = await press.get(`/maintenance/workspace/${id}/work-centers`);
  const workCenters = Object.values(answer).find(Array.isArray) ?? answer;
  const center = async (name) =>
    workCenters.find((entry) => entry.name === name) ??
    (await press.call("POST", `/maintenance/workspace/${id}/work-centers`, {
      name,
      siteId: site.id,
    }));
  const saw = await center("Tube saw");
  const coating = await center("Coating line 1");
  const bench = await center("Finishing bench");
  const rates = await press.get(`/costing/workspace/${id}/rates`);
  const known = rates.rates ?? rates;
  const rate = async (kind, subjectType, subjectId, rateMinor) => {
    const there = known.some(
      (entry) =>
        entry.kind === kind &&
        (entry.subjectId ?? null) === (subjectId ?? null),
    );
    if (there) return;
    await press.call("POST", `/costing/workspace/${id}/rates`, {
      kind,
      subjectType,
      ...(subjectId ? { subjectId } : {}),
      rateMinor,
      validFrom: day(-90),
    });
  };
  await rate("labour", "default", null, 2800);
  await rate("machine", "work_center", coating.id, 4200);

  // ----------------------------------------------------------------- items
  const item = async (name, body, unitCost) => {
    const { items } = await press.get(`/items/workspace/${id}`, {
      q: name,
      limit: 50,
    });
    const there = items.find((entry) => entry.name === name);
    if (there) return there;
    const made = await press.call("POST", `/items/workspace/${id}`, {
      name,
      kind: "part",
      ...body,
    });
    if (unitCost) {
      await press.call("PUT", `/items/item/${made.id}/cost`, {
        unitCost,
        locked: false,
      });
    }
    return made;
  };
  const roller = await item("Guide roller, coated", {
    supply: "make",
    tracking: "batch",
  });
  const tube = await item(
    "Roller tube, steel 60 mm",
    { supply: "buy", tracking: "quantity" },
    "14.2",
  );
  const compound = await item(
    "Coating compound",
    { kind: "material", supply: "buy", tracking: "batch" },
    "9.6",
  );
  const cap = await item(
    "End cap, 60 mm",
    { supply: "buy", tracking: "quantity" },
    "1.15",
  );

  // ------------------------------------------------------ work instruction
  const list = `/work-instructions/${id}/instructions`;
  const NAME = "Coat a guide roller";
  const found = await press.get(list, { q: NAME });
  let instruction = (found.instructions ?? found).find(
    (entry) => entry.name === NAME,
  );
  if (!instruction) {
    instruction = await press.call("POST", list, {
      name: NAME,
      description: "From the cleaned tube to the cured coating.",
      itemId: roller.id,
    });
    const full = await press.get(`${list}/${instruction.id}`);
    const draft = full.draft?.id ?? full.draftVersionId ?? full.version?.id;
    const at = `${list}/${instruction.id}/versions/${draft}`;
    for (const step of [
      {
        title: "Clean the tube",
        content:
          "Wipe the tube with solvent until a **white cloth stays clean**. Wear gloves.",
        required: true,
      },
      {
        title: "Set the oven",
        content: "Bring the curing oven to its working heat before you coat.",
        checkKind: "number",
        checkLabel: "Oven temperature",
        min: "145",
        max: "155",
        unit: "°C",
        required: true,
      },
      {
        title: "Coat the tube",
        content:
          "1. Mix the compound for two minutes.\n2. Coat in one even pass.\n3. Hang the roller in the oven for 40 minutes.",
      },
      {
        title: "Check the coating",
        content: "Look for bubbles and bare spots along the whole roller.",
        checkKind: "pass_fail",
        checkLabel: "The coating is even",
        required: true,
      },
    ]) {
      await press.call("POST", `${at}/steps`, step);
    }
    await press.call("POST", `${at}/publish`, { note: "First version" });
  }

  // ----------------------------------------------------------- make method
  const methods = await press.get(`/items/item/${roller.id}/methods`);
  if ((methods.methods ?? methods).length === 0) {
    const created = await press.call(
      "POST",
      `/items/item/${roller.id}/methods`,
      {},
    );
    const method = created.id ?? created.method.id;
    for (const [component, quantity] of [
      [tube, "1"],
      [compound, "0.5"],
      [cap, "2"],
    ]) {
      await press.call("POST", `/items/method/${method}/lines`, {
        componentItemId: component.id,
        quantity,
      });
    }
    for (const operation of [
      {
        name: "Cut the tube",
        workCenterId: saw.id,
        setupMinutes: "10",
        runMinutes: "2",
      },
      {
        name: "Coat the roller",
        workCenterId: coating.id,
        setupMinutes: "25",
        runMinutes: "4",
        workInstructionId: instruction.id,
      },
      {
        name: "Fit the end caps",
        type: "assembly",
        workCenterId: bench.id,
        runMinutes: "1.5",
      },
    ]) {
      await press.call("POST", `/items/method/${method}/operations`, operation);
    }
    await press.call("POST", `/items/method/${method}/activate`, {});
  }

  // ----------------------------------------------------------------- stock
  const stock = `/inventory/${id}`;
  const REFERENCE = "Delivery note 90417";
  const { documents } = await press.get(`${stock}/documents`, { q: REFERENCE });
  const receipt =
    documents.find((entry) => entry.reference === REFERENCE) ??
    (await press.call("POST", `${stock}/documents`, {
      kind: "receipt",
      purpose: "supplier",
      partnerName: "Harbour Coatings",
      siteId: site.id,
      reference: REFERENCE,
      lines: [
        { itemId: tube.id, quantity: "180" },
        { itemId: cap.id, quantity: "400" },
        {
          itemId: compound.id,
          quantity: "90",
          lots: [
            { number: "CMP-2291", quantity: "50", expiresOn: day(24) },
            { number: "CMP-2304", quantity: "40", expiresOn: day(160) },
          ],
        },
      ],
    }));
  if (receipt.status === "draft") {
    await press.call("POST", `${stock}/documents/${receipt.id}/post`, {});
  }

  // ---------------------------------------------------------- work orders
  const root = `/production/${id}`;
  const orderFor = async (reference, body) => {
    const { orders } = await press.get(`${root}/orders`, { q: reference });
    const there = orders.find((entry) => entry.reference === reference);
    const ref =
      there ??
      (await press.call("POST", `${root}/orders`, {
        itemId: roller.id,
        siteId: site.id,
        reference,
        idempotencyKey: `docs-shots-${reference.replaceAll(" ", "-")}`,
        ...body,
      }));
    return press.get(`${root}/orders/${ref.id}`);
  };
  /** Sends it, and once more with the warnings it answers with. */
  const go = async (client, path, body = {}) => {
    try {
      return await client.call("POST", path, body);
    } catch (error) {
      const codes = [...String(error.message).matchAll(/"code":"([a-z_]+)"/g)]
        .map((match) => match[1])
        .filter((code) => code !== "warnings");
      if (codes.length === 0) throw error;
      return client.call("POST", path, {
        ...body,
        acknowledgedWarnings: [...new Set(codes)],
      });
    }
  };
  const lots = async () =>
    (await press.get(`/lots/${id}/lots`, { q: "CMP-" })).lots;
  /** Takes what is still missing out of stock. */
  const issueAll = async (target, lotNumber) => {
    const { materials } = await press.get(
      `${root}/orders/${target.id}/materials`,
    );
    const open = materials.filter(({ remaining }) => Number(remaining) > 0);
    if (open.length === 0) return;
    const lot = (await lots()).find((entry) => entry.number === lotNumber);
    await go(press, `${root}/orders/${target.id}/materials/issue`, {
      lines: open.map(
        ({ id: materialId, item: { id: itemId }, remaining }) => ({
          materialId,
          quantity: remaining,
          ...(itemId === compound.id
            ? { lots: [{ lotId: lot.id, quantity: remaining }] }
            : {}),
        }),
      ),
    });
  };

  const REASON = "Bubbles in the coating";
  const { reasons } = await press.get(`${root}/reasons`, { kind: "scrap" });
  const bubbles =
    reasons.find((entry) => entry.name === REASON) ??
    (await press.call("POST", `${root}/reasons`, {
      kind: "scrap",
      name: REASON,
    }));

  const done = await orderFor("Job 4407", {
    quantity: "40",
    startDate: day(-9),
    dueDate: day(-2),
    customerName: "Fenwick Tools",
  });
  if (["draft", "released", "in_progress"].includes(done.status)) {
    if (done.status === "draft") {
      await go(press, `${root}/orders/${done.id}/release`);
    }
    await issueAll(done, "CMP-2291");
    // Finishing the last operation completes the order.
    for (const [index, operation] of done.operations.entries()) {
      if (operation.status === "done") continue;
      const at = `${root}/floor/operations/${operation.id}`;
      const who = index === 1 ? priya : press;
      const [from, till] = [
        [9.5, 8],
        [7.9, 4.8],
        [4.6, 3.5],
      ][index];
      await go(who, `${at}/start`, { kind: "labour", ...ago(from) });
      if (index === 1) {
        await go(who, `${at}/start`, { kind: "machine", ...ago(from - 0.5) });
        if (Number(operation.scrappedQuantity) === 0) {
          await go(who, `${at}/reports`, {
            kind: "scrap",
            quantity: "2",
            reasonId: bubbles.id,
            ...ago(till + 0.2),
          });
        }
        await go(who, `${at}/pause`, { kind: "machine", ...ago(till + 0.1) });
      }
      await go(who, `${at}/finish`, {
        good: index === 0 ? "40" : "38",
        ...(index === 0 ? {} : { shortReason: "Two rollers had bubbles" }),
        ...ago(till),
      });
    }
  }
  const saved = await press.get(`${root}/orders/${done.id}/records`);
  if ((Object.values(saved).find(Array.isArray) ?? saved).length === 0) {
    await press.call("POST", `${root}/orders/${done.id}/records`, {});
  }

  const running = await orderFor("Job 4412", {
    quantity: "60",
    startDate: day(-1),
    dueDate: day(3),
    priority: "high",
    customerName: "Northline Conveyors",
  });
  const [cut, coat] = running.operations;
  if (running.status === "draft") {
    await go(press, `${root}/orders/${running.id}/release`);
  }
  await issueAll(running, "CMP-2304");
  const floor = `${root}/floor/operations`;
  if (cut.status !== "done") {
    await go(priya, `${floor}/${cut.id}/start`, {
      kind: "labour",
      ...ago(3.2),
    });
    await go(priya, `${floor}/${cut.id}/finish`, { good: "60", ...ago(1.1) });
  }
  if (Number(coat.goodQuantity) === 0) {
    await go(press, `${floor}/${coat.id}/start`, { kind: "labour", ...ago(1) });
    for (const [kind, quantity] of [
      ["good", "24"],
      ["scrap", "1"],
    ]) {
      await go(press, `${floor}/${coat.id}/reports`, {
        kind,
        quantity,
        ...(kind === "scrap" ? { reasonId: bubbles.id } : {}),
      });
    }
  }
  // Something may have paused it since the last run (the machine stopped, the
  // person clocked out); the floor pictures show it running.
  const now = (await orderFor("Job 4412", {})).operations.find(
    (entry) => entry.id === coat.id,
  );
  if (now.status === "paused") {
    await go(press, `${floor}/${coat.id}/start`, { kind: "labour" });
  }
  const waiting = await orderFor("Job 4415", {
    quantity: "30",
    startDate: day(2),
    dueDate: day(7),
  });
  if (waiting.status === "draft") {
    await go(press, `${root}/orders/${waiting.id}/release`);
  }
  await orderFor("Job 4420", {
    quantity: "120",
    startDate: day(9),
    dueDate: day(16),
    customerName: "Fenwick Tools",
  });

  // ---------------------------------------------------------------- recall
  const suspect = (await lots()).find((entry) => entry.number === "CMP-2291");
  const { recalls } = await press.get(`/lots/${id}/recalls`, {
    q: "Compound may not cure",
  });
  const recall =
    recalls[0] ??
    (await press.call("POST", `/lots/${id}/recalls`, {
      lotIds: [suspect.id],
      title: "Compound may not cure",
      reason: "The supplier reported a wrong hardener in this batch.",
      hold: true,
      projectId: null,
      idempotencyKey: "docs-shots-recall-1",
    }));
  return {
    done: done.id,
    running: running.id,
    operation: coat.id,
    instruction: instruction.id,
    compound: suspect,
    recall: recall.id ?? recall.recall?.id,
  };
}
